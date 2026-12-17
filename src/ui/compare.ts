/* Before / after compare dialog.
 *
 * Loaded on demand so the GIF encoder and recorder code stay out of the first
 * paint bundle. The "before" frame is the same project with layer ops removed,
 * fitted to the edited frame's geometry; the "after" frame is the normal
 * render pipeline. Video uses MediaRecorder when available, otherwise the
 * dialog falls back to the bundled GIF encoder.
 */

import { encodeGif, type RgbaFrame } from "../core/gif";
import { renderProject } from "../core/render";
import type { Project } from "../core/types";
import { downloadBlob } from "./download";

type Notify = (message: string, tone?: "info" | "warn") => void;

interface CompareSources {
  before: HTMLCanvasElement;
  after: HTMLCanvasElement;
  width: number;
  height: number;
}

const COMPARE_DURATION = 2000;
const COMPARE_PREVIEW_SIDE = 900;
const COMPARE_VIDEO_SIDE = 1280;
const COMPARE_GIF_SIDE = 720;
const COMPARE_GIF_FRAMES = 20;

const compareDialog = document.querySelector<HTMLDialogElement>("#compareDialog")!;
const compareStage = document.querySelector<HTMLDivElement>("#compareStage")!;
const compareCanvas = document.querySelector<HTMLCanvasElement>("#compareCanvas")!;
const compareLoading = document.querySelector<HTMLDivElement>("#compareLoading")!;
const compareScrub = document.querySelector<HTMLDivElement>("#compareScrub")!;
const compareDivider = document.querySelector<HTMLDivElement>("#compareDivider")!;
const compareSliderOut = document.querySelector<HTMLOutputElement>("#compareSliderOut")!;
const compareCredit = document.querySelector<HTMLInputElement>("#compareCredit")!;
const compareFormat = document.querySelector<HTMLSelectElement>("#compareFormat")!;
const compareMeta = document.querySelector<HTMLParagraphElement>("#compareMeta")!;
const comparePlayBtn = document.querySelector<HTMLButtonElement>("#comparePlay")!;
const compareExportBtn = document.querySelector<HTMLButtonElement>("#compareExport")!;

let currentProject: Project | null = null;
let notify: Notify = () => {};
let compareSources: CompareSources | null = null;
// Divider position from the left edge: 0 = all after (edit), 1 = all before.
let compareProgress = 0.5;
let compareFrame = 0;
let compareRenderToken = 0;
let compareBusy = false;
let compareVideoMime: string | null = null;
let compareDrag: { pointerId: number } | null = null;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function compareCanvasFor(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  width: number,
  height: number,
): void {
  const scale = Math.max(width / source.width, height / source.height);
  const drawWidth = source.width * scale;
  const drawHeight = source.height * scale;
  ctx.drawImage(
    source,
    (width - drawWidth) / 2,
    (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

function drawCredit(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const pad = Math.max(8, Math.round(width * 0.012));
  const fontSize = Math.max(11, Math.round(width * 0.018));
  const text = "Made with Photo Editor";
  ctx.save();
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const textWidth = ctx.measureText(text).width;
  const boxWidth = textWidth + pad * 2;
  const boxHeight = fontSize + pad * 1.2;
  const x = width - boxWidth - pad;
  const y = height - boxHeight - pad;
  ctx.fillStyle = "rgba(8, 10, 14, 0.64)";
  ctx.fillRect(x, y, boxWidth, boxHeight);
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + pad, y + boxHeight / 2);
  ctx.restore();
}

/**
 * Draws one compare frame. The divider sits at `position` (0 = left edge,
 * 1 = right edge): the original is shown to its left and the edited result to
 * its right, so sliding fully left reveals the edit and fully right the
 * original.
 */
function drawCompareFrame(
  ctx: CanvasRenderingContext2D,
  sources: CompareSources,
  position: number,
  credit: boolean,
  showHandle = true,
): void {
  const { width, height, before, after } = sources;
  const split = Math.round(width * clamp01(position));
  ctx.clearRect(0, 0, width, height);

  if (split > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, split, height);
    ctx.clip();
    ctx.drawImage(before, 0, 0, width, height);
    ctx.restore();
  }
  if (split < width) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(split, 0, width - split, height);
    ctx.clip();
    ctx.drawImage(after, 0, 0, width, height);
    ctx.restore();
  }

  if (showHandle && split > 0 && split < width) {
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.fillRect(split - 1, 0, 2, height);
    const radius = Math.max(9, Math.round(Math.min(width, height) * 0.025));
    ctx.beginPath();
    ctx.arc(split, height / 2, radius, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(16, 20, 28, 0.84)";
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, radius * 0.14);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(split - radius * 0.34, height / 2);
    ctx.lineTo(split - radius * 0.1, height / 2 - radius * 0.24);
    ctx.moveTo(split - radius * 0.34, height / 2);
    ctx.lineTo(split - radius * 0.1, height / 2 + radius * 0.24);
    ctx.moveTo(split + radius * 0.34, height / 2);
    ctx.lineTo(split + radius * 0.1, height / 2 - radius * 0.24);
    ctx.moveTo(split + radius * 0.34, height / 2);
    ctx.lineTo(split + radius * 0.1, height / 2 + radius * 0.24);
    ctx.stroke();
    ctx.restore();
  }

  if (credit) drawCredit(ctx, width, height);
}

function projectWithoutOps(source: Project): Project {
  return {
    ...source,
    layers: source.layers.map((layer) => ({ ...layer, ops: [] })),
  };
}

async function buildCompareSources(maxSide: number): Promise<CompareSources | null> {
  if (!currentProject) return null;
  const after = await renderProject(currentProject, maxSide);
  const beforeRaw = await renderProject(projectWithoutOps(currentProject), maxSide);
  if (!after || !beforeRaw) return null;

  const before = compareCanvasFor(after.width, after.height);
  const ctx = before.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  drawCover(ctx, beforeRaw, after.width, after.height);
  return { before, after, width: after.width, height: after.height };
}

function drawComparePreview(): void {
  if (!compareSources) return;
  const ctx = compareCanvas.getContext("2d");
  if (!ctx) return;
  // The DOM divider overlays the canvas in the dialog, so skip the drawn handle.
  drawCompareFrame(ctx, compareSources, compareProgress, compareCredit.checked, false);
}

function syncComparePosition(): void {
  const percent = Math.round(compareProgress * 100);
  const beforeShare = percent;
  const afterShare = 100 - percent;
  compareDivider.style.left = `${compareProgress * 100}%`;
  compareScrub.setAttribute("aria-valuenow", String(percent));
  compareScrub.setAttribute(
    "aria-valuetext",
    `${beforeShare}% original on the left, ${afterShare}% edited on the right`,
  );
  compareSliderOut.textContent = `${percent}%`;
  drawComparePreview();
}

function setCompareProgress(value: number): void {
  compareProgress = clamp01(value);
  syncComparePosition();
}

function setCompareInteractive(enabled: boolean): void {
  compareScrub.setAttribute("aria-disabled", String(!enabled));
  compareScrub.tabIndex = enabled ? 0 : -1;
  if (!enabled && compareDrag) {
    compareDrag = null;
    compareScrub.classList.remove("dragging");
  }
}

function comparePositionFromEvent(event: PointerEvent): number {
  const rect = compareScrub.getBoundingClientRect();
  return clamp01((event.clientX - rect.left) / Math.max(1, rect.width));
}

compareScrub.addEventListener("pointerdown", (event) => {
  if (!compareSources || compareBusy || (event.pointerType === "mouse" && event.button !== 0)) {
    return;
  }
  stopComparePlay();
  compareDrag = { pointerId: event.pointerId };
  compareScrub.setPointerCapture(event.pointerId);
  compareScrub.classList.add("dragging");
  compareScrub.focus({ preventScroll: true });
  setCompareProgress(comparePositionFromEvent(event));
  event.preventDefault();
});

compareScrub.addEventListener("pointermove", (event) => {
  if (!compareDrag || event.pointerId !== compareDrag.pointerId) return;
  setCompareProgress(comparePositionFromEvent(event));
});

const endCompareDrag = (event: PointerEvent): void => {
  if (!compareDrag || event.pointerId !== compareDrag.pointerId) return;
  compareDrag = null;
  compareScrub.classList.remove("dragging");
  if (compareScrub.hasPointerCapture(event.pointerId)) {
    compareScrub.releasePointerCapture(event.pointerId);
  }
};
compareScrub.addEventListener("pointerup", endCompareDrag);
compareScrub.addEventListener("pointercancel", endCompareDrag);

compareScrub.addEventListener("keydown", (event) => {
  if (!compareSources || compareBusy) return;
  const step = event.shiftKey ? 0.1 : 0.02;
  let next: number | null = null;
  if (event.key === "ArrowLeft") next = compareProgress - step;
  else if (event.key === "ArrowRight") next = compareProgress + step;
  else if (event.key === "PageDown") next = compareProgress - 0.1;
  else if (event.key === "PageUp") next = compareProgress + 0.1;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = 1;
  if (next === null) return;
  event.preventDefault();
  stopComparePlay();
  setCompareProgress(next);
});

function stopComparePlay(): void {
  if (compareFrame) cancelAnimationFrame(compareFrame);
  compareFrame = 0;
  comparePlayBtn.textContent = "Play sweep";
}

function playCompare(): void {
  if (!compareSources || compareBusy) return;
  if (compareFrame) {
    stopComparePlay();
    return;
  }
  const start = performance.now();
  comparePlayBtn.textContent = "Stop";
  const tick = (now: number) => {
    const progress = clamp01((now - start) / COMPARE_DURATION);
    // Sweep from the full original to the full edit.
    compareProgress = 1 - progress;
    syncComparePosition();
    if (progress < 1) {
      compareFrame = requestAnimationFrame(tick);
    } else {
      compareFrame = 0;
      comparePlayBtn.textContent = "Play sweep";
    }
  };
  compareFrame = requestAnimationFrame(tick);
}

function detectVideoMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
    "video/mp4;codecs=avc1",
    "video/mp4",
  ];
  if (typeof MediaRecorder.isTypeSupported !== "function") return null;
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) ?? null;
}

function updateCompareMeta(): void {
  if (!compareSources) {
    compareMeta.textContent = "Preparing preview…";
    return;
  }
  const dimensions = `${compareSources.width} × ${compareSources.height} px preview`;
  if (compareFormat.value === "gif") {
    const note = compareVideoMime ? "" : " · video recording not available in this browser";
    compareMeta.textContent = `GIF · ${dimensions} · ${COMPARE_GIF_FRAMES} frames · 2 s · max 720 px${note}`;
  } else if (compareVideoMime) {
    compareMeta.textContent = `Video · ${dimensions} · 2 s · max 1280 px`;
  } else {
    compareMeta.textContent = "Video recording is not available here — GIF is used instead.";
  }
}

export async function openCompare(source: Project, onNotify: Notify): Promise<void> {
  if (compareDialog.open) return;
  currentProject = source;
  notify = onNotify;

  compareRenderToken += 1;
  const token = compareRenderToken;
  stopComparePlay();
  compareSources = null;
  compareProgress = 0.5;
  syncComparePosition();
  compareCredit.checked = false;
  compareStage.dataset.ready = "false";
  compareLoading.textContent = "Preparing preview…";
  compareMeta.textContent = "Preparing preview…";
  comparePlayBtn.disabled = true;
  compareExportBtn.disabled = true;
  setCompareInteractive(false);
  compareFormat.disabled = true;
  compareCredit.disabled = true;

  compareVideoMime = detectVideoMime();
  const videoOption = compareFormat.querySelector<HTMLOptionElement>('option[value="video"]');
  if (videoOption) {
    videoOption.disabled = !compareVideoMime;
    videoOption.textContent = compareVideoMime?.includes("mp4")
      ? "MP4 video · 2 s"
      : "WebM video · 2 s";
  }
  compareFormat.value = compareVideoMime ? "video" : "gif";

  compareDialog.returnValue = "cancel";
  compareDialog.showModal();

  try {
    const sources = await buildCompareSources(COMPARE_PREVIEW_SIDE);
    if (token !== compareRenderToken) return;
    if (!sources) throw new Error("nothing to render");

    compareSources = sources;
    compareCanvas.width = sources.width;
    compareCanvas.height = sources.height;
    compareStage.dataset.ready = "true";
    setCompareInteractive(true);
    compareFormat.disabled = false;
    compareCredit.disabled = false;
    comparePlayBtn.disabled = false;
    compareExportBtn.disabled = false;
    syncComparePosition();
    updateCompareMeta();
  } catch (error) {
    if (token !== compareRenderToken) return;
    const message = error instanceof Error ? error.message : String(error);
    compareLoading.textContent = "Could not build the comparison.";
    compareMeta.textContent = `Could not build the comparison — ${message}`;
    notify("Could not build the before / after preview", "warn");
  }
}

async function recordCompareVideoAttempt(
  canvas: HTMLCanvasElement,
  sources: CompareSources,
  mime: string,
  credit: boolean,
): Promise<Blob> {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  // Start fully on the original; the sweep reveals the edit.
  drawCompareFrame(ctx, sources, 1, credit);

  if (typeof canvas.captureStream !== "function") {
    throw new Error("canvas capture is unavailable");
  }
  // Prefer explicit frame submission: it is deterministic across browsers and
  // avoids relying on the compositor to notice changes to an offscreen canvas.
  let stream = canvas.captureStream(0);
  let track = stream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  const manualFrames = typeof track?.requestFrame === "function";
  if (!manualFrames) {
    for (const existing of stream.getTracks()) existing.stop();
    stream = canvas.captureStream(30);
    track = stream.getVideoTracks()[0];
  }
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 6_000_000,
  });
  const chunks: BlobPart[] = [];
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.addEventListener("stop", () => resolve(), { once: true });
    recorder.addEventListener("error", () => reject(new Error("the video recorder failed")), {
      once: true,
    });
  });

  recorder.start(250);

  // Drive capture from a timer instead of animation frames. Chromium can defer
  // the recorder's start-up until the canvas track receives its first explicit
  // frame; a steady timer keeps frames flowing while the encoder warms up.
  const frameInterval = 1000 / 30;
  const start = performance.now();
  await new Promise<void>((resolve) => {
    const tick = () => {
      const progress = clamp01((performance.now() - start) / COMPARE_DURATION);
      drawCompareFrame(ctx, sources, 1 - progress, credit);
      if (manualFrames) track?.requestFrame?.();
      if (progress < 1) window.setTimeout(tick, frameInterval);
      else resolve();
    };
    tick();
  });
  // Give the stream a moment to receive the final frame.
  await new Promise((resolve) => setTimeout(resolve, 120));
  try {
    recorder.stop();
  } catch {
    /* already stopped */
  }
  try {
    // Stop the tracks only after the recorder has flushed its final chunk.
    await stopped;
  } finally {
    for (const existing of stream.getTracks()) existing.stop();
  }
  return new Blob(chunks, { type: mime });
}

async function recordCompareVideo(sources: CompareSources, mime: string): Promise<Blob> {
  const canvas = compareCanvasFor(sources.width, sources.height);
  const credit = compareCredit.checked;
  // Some browsers need one warm-up pass before the encoder accepts frames from
  // a canvas stream. A second pass on the same canvas is reliable, so try twice
  // before giving up rather than failing the export.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const blob = await recordCompareVideoAttempt(canvas, sources, mime, credit);
    if (blob.size >= 1024) return blob;
  }
  throw new Error("the recorder produced an empty video");
}

async function buildCompareGif(
  sources: CompareSources,
  onProgress: (done: number, total: number) => void,
): Promise<Blob> {
  const canvas = compareCanvasFor(sources.width, sources.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas is unavailable");
  const credit = compareCredit.checked;
  const frames: RgbaFrame[] = [];

  for (let index = 0; index < COMPARE_GIF_FRAMES; index += 1) {
    const progress = index / (COMPARE_GIF_FRAMES - 1);
    drawCompareFrame(ctx, sources, 1 - progress, credit);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    frames.push({
      width: canvas.width,
      height: canvas.height,
      data: new Uint8ClampedArray(image.data),
    });
    onProgress(index + 1, COMPARE_GIF_FRAMES);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const delayCs = Math.round(COMPARE_DURATION / COMPARE_GIF_FRAMES / 10);
  const bytes = encodeGif(frames, { delayCs, loop: 0, dither: true });
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new Blob([buffer], { type: "image/gif" });
}

function fileStamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

async function exportCompare(): Promise<void> {
  if (!currentProject || !compareSources || compareBusy) return;
  stopComparePlay();
  const token = compareRenderToken;
  const format = compareFormat.value;
  const name = `${currentProject.name || "compare"}-${fileStamp()}`;
  compareBusy = true;
  compareExportBtn.disabled = true;
  comparePlayBtn.disabled = true;
  setCompareInteractive(false);
  compareFormat.disabled = true;
  compareCredit.disabled = true;

  try {
    const maxSide = format === "gif" ? COMPARE_GIF_SIDE : COMPARE_VIDEO_SIDE;
    compareMeta.textContent = "Rendering at export size…";
    const sources = await buildCompareSources(maxSide);
    if (token !== compareRenderToken || !compareDialog.open) return;
    if (!sources) throw new Error("nothing to render");

    if (format === "gif") {
      compareMeta.textContent = "Capturing GIF frames…";
      const blob = await buildCompareGif(sources, (done, total) => {
        compareMeta.textContent = `Capturing GIF frames… ${done}/${total}`;
      });
      if (token !== compareRenderToken || !compareDialog.open) return;
      downloadBlob(blob, `${name}.gif`);
      notify(`GIF exported · ${Math.round(blob.size / 1024)} KB`);
    } else {
      if (!compareVideoMime) throw new Error("video recording is not supported");
      compareMeta.textContent = "Recording 2-second video…";
      const blob = await recordCompareVideo(sources, compareVideoMime);
      if (token !== compareRenderToken || !compareDialog.open) return;
      const extension = compareVideoMime.includes("mp4") ? "mp4" : "webm";
      downloadBlob(blob, `${name}.${extension}`);
      notify(`Video exported · ${Math.round(blob.size / 1024)} KB`);
    }
    compareDialog.close("ok");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    compareMeta.textContent = `Export failed — ${message}`;
    notify(`Export failed — ${message}`, "warn");
  } finally {
    compareBusy = false;
    if (compareDialog.open) {
      compareExportBtn.disabled = false;
      comparePlayBtn.disabled = false;
      setCompareInteractive(true);
      compareFormat.disabled = false;
      compareCredit.disabled = false;
      updateCompareMeta();
    }
  }
}

comparePlayBtn.addEventListener("click", playCompare);
compareExportBtn.addEventListener("click", () => void exportCompare());
compareCredit.addEventListener("change", drawComparePreview);
compareFormat.addEventListener("change", updateCompareMeta);
compareDialog.addEventListener("close", () => {
  compareRenderToken += 1;
  stopComparePlay();
  compareSources = null;
  currentProject = null;
  compareStage.dataset.ready = "false";
  comparePlayBtn.disabled = true;
  compareExportBtn.disabled = true;
  setCompareInteractive(false);
  compareFormat.disabled = true;
  compareCredit.disabled = true;
});
