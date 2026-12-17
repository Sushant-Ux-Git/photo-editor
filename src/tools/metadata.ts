import {
  describeBytes,
  parsePhotoMetadata,
  type MetadataKind,
  type PhotoMetadata,
} from "../core/exif";
import { loadStoredProject } from "../core/idb";
import { loadAutosave } from "../core/project";
import {
  cleanFileName,
  loadCleanOnDownload,
  mimeFromDataUrl,
  originalFileName,
  saveCleanOnDownload,
} from "../core/privacy";
import { downloadBlob } from "../ui/download";
import { applyTheme, loadTheme, saveTheme, watchSystemTheme, type ThemeChoice } from "../ui/theme";

const $ = <T extends Element>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element ${selector}`);
  return element;
};

const stage = $<HTMLDivElement>("#metaStage");
const view = $<HTMLCanvasElement>("#metaView");
const empty = $<HTMLDivElement>("#metaEmpty");
const status = $<HTMLParagraphElement>("#metaStatus");
const fileInput = $<HTMLInputElement>("#metaFile");
const importBtn = $<HTMLButtonElement>("#metaImport");
const emptyImport = $<HTMLButtonElement>("#metaEmptyImport");
const downloadBtn = $<HTMLButtonElement>("#metaDownload");
const originalBtn = $<HTMLButtonElement>("#metaOriginal");
const removeBtn = $<HTMLButtonElement>("#metaRemove");
const cleanEveryInput = $<HTMLInputElement>("#metaCleanEvery");
const cleanHint = $<HTMLParagraphElement>("#metaCleanHint");
const formatSelect = $<HTMLSelectElement>("#metaFormat");
const optionMeta = $<HTMLSpanElement>("#metaOptionMeta");
const badge = $<HTMLSpanElement>("#metaBadge");
const countMeta = $<HTMLSpanElement>("#metaCount");
const summaryText = $<HTMLParagraphElement>("#metaSummaryText");
const blocksEl = $<HTMLDivElement>("#metaBlocks");
const warningEl = $<HTMLDivElement>("#metaWarning");
const listEl = $<HTMLDivElement>("#metaList");
const noTagsEl = $<HTMLParagraphElement>("#metaNoTags");
const unreadableEl = $<HTMLParagraphElement>("#metaUnreadable");
const dropzone = $<HTMLDivElement>("#metaDrop");
const toasts = $<HTMLDivElement>("#metaToasts");
const offlineBadge = $<HTMLSpanElement>("#metaOffline");
const themeToggle = $<HTMLButtonElement>("#themeToggle");
const infoSection = $<HTMLDetailsElement>("#metaInfo");
const optionsSection = $<HTMLDetailsElement>("#metaOptions");

interface LoadedPhoto {
  blob: Blob;
  /** Original name without a directory; used for download names. */
  name: string;
  width: number;
  height: number;
  metadata: PhotoMetadata;
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

const KIND_LABEL: Record<MetadataKind, string> = {
  location: "Location",
  camera: "Camera",
  date: "Dates",
  software: "Software",
  rights: "Rights",
  technical: "Technical",
};

let photo: LoadedPhoto | null = null;
let cleanEvery = true;
let reading = false;

const storage = (() => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
})();

/* ------------------------------------------------------------------ toasts */

function toast(message: string, tone: "info" | "warn" = "info"): void {
  const element = document.createElement("div");
  element.className = `toast${tone === "warn" ? " warn" : ""}`;
  element.textContent = message;
  toasts.appendChild(element);
  requestAnimationFrame(() => element.classList.add("shown"));
  window.setTimeout(() => {
    element.classList.remove("shown");
    window.setTimeout(() => element.remove(), 220);
  }, 4200);
}

/* ----------------------------------------------------------------- decoding */

async function decodeImage(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Older engines reject the options object; <img> decoding below applies
      // EXIF orientation by default and is the safe fallback.
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The browser could not decode this photo"));
    });
    image.src = url;
    await loaded;
    try {
      await image.decode();
    } catch {
      // It already loaded; a failed decode() only means there is nothing to flush.
    }
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function drawPreview(decoded: DecodedImage): void {
  const longest = Math.max(decoded.width, decoded.height);
  const scale = Math.min(1, 1600 / longest);
  view.width = Math.max(1, Math.round(decoded.width * scale));
  view.height = Math.max(1, Math.round(decoded.height * scale));
  const ctx = view.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  ctx.clearRect(0, 0, view.width, view.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(decoded.source, 0, 0, view.width, view.height);
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The browser could not encode the cleaned image"));
      },
      type,
      quality,
    );
  });
}

/* ------------------------------------------------------------------- render */

function formatName(metadata: PhotoMetadata, mime: string): string {
  if (metadata.format === "jpeg") return "JPEG";
  if (metadata.format === "png") return "PNG";
  if (metadata.format === "webp") return "WebP";
  const subtype = mime.replace(/^image\//, "").trim();
  return subtype ? subtype.toUpperCase() : "Image";
}

function setBadge(text: string, warn = false): void {
  badge.textContent = text;
  badge.classList.toggle("warn", warn);
}

function renderMetadata(): void {
  if (!photo) return;
  const { metadata } = photo;
  const tags = metadata.tags;
  const blockCount = metadata.blocks.length;
  // A standard sRGB ICC profile is normal in camera and encoder output and is
  // not personal information; keep it visible as a chip but do not let it turn
  // an otherwise clean photo into a warning.
  const personalBlocks = metadata.blocks.filter((block) => block !== "ICC colour profile");
  const personalBlockCount = personalBlocks.length;
  const gps = metadata.gps;
  const location = gps !== null || tags.some((tag) => tag.kind === "location");

  if (gps) setBadge("GPS found", true);
  else if (tags.length) setBadge(`${tags.length} tag${tags.length === 1 ? "" : "s"}`);
  else if (personalBlockCount) {
    setBadge(`${personalBlockCount} block${personalBlockCount === 1 ? "" : "s"}`);
  } else if (metadata.readable) setBadge("No metadata");
  else setBadge("Unreadable", true);

  countMeta.textContent = tags.length
    ? `${tags.length} field${tags.length === 1 ? "" : "s"}`
    : metadata.readable
      ? "none"
      : "unknown";

  summaryText.textContent = tags.length || blockCount
    ? `${formatName(metadata, photo.blob.type)} · ${describeBytes(photo.blob.size)} · ${photo.width} × ${photo.height} px`
    : `No standard camera, date or location fields were found in this ${formatName(metadata, photo.blob.type)}. A clean download still re-encodes the photo.`;

  blocksEl.replaceChildren(
    ...metadata.blocks.map((block) => {
      const chip = document.createElement("span");
      chip.className = "meta-chip";
      chip.textContent = block;
      return chip;
    }),
  );
  blocksEl.hidden = blockCount === 0;

  warningEl.hidden = !location;
  if (location) {
    const detail = warningEl.querySelector("span");
    if (detail) {
      detail.textContent = gps
        ? `GPS coordinates ${Math.abs(gps.latitude).toFixed(5)}° ${gps.latitude >= 0 ? "N" : "S"}, ${Math.abs(gps.longitude).toFixed(5)}° ${gps.longitude >= 0 ? "E" : "W"} are embedded. Cleaning removes them.`
        : "This photo carries location text. Cleaning removes it.";
    }
  }

  const rows: HTMLElement[] = [];
  let currentKind: MetadataKind | null = null;
  for (const tag of tags) {
    if (tag.kind !== currentKind) {
      currentKind = tag.kind;
      const heading = document.createElement("div");
      heading.className = "meta-group";
      heading.setAttribute("role", "presentation");
      heading.textContent = KIND_LABEL[tag.kind];
      rows.push(heading);
    }
    const row = document.createElement("div");
    row.className = `meta-row${tag.sensitive ? " is-warning" : ""}`;
    row.setAttribute("role", "listitem");
    const label = document.createElement("span");
    label.className = "meta-label";
    label.textContent = tag.label;
    const value = document.createElement("span");
    value.className = "meta-value";
    value.textContent = tag.value;
    row.append(label, value);
    rows.push(row);
  }
  listEl.replaceChildren(...rows);
  listEl.hidden = rows.length === 0;
  noTagsEl.hidden = tags.length > 0 || !metadata.readable;
  unreadableEl.hidden = metadata.readable;

  syncUi();
}

function syncUi(): void {
  const hasPhoto = photo !== null;
  stage.classList.toggle("has-photo", hasPhoto);
  empty.hidden = hasPhoto;
  removeBtn.hidden = !hasPhoto;
  importBtn.textContent = hasPhoto ? "Change photo" : "Choose photo";
  downloadBtn.disabled = !hasPhoto || reading;
  formatSelect.disabled = !hasPhoto || reading;
  cleanEveryInput.checked = cleanEvery;
  originalBtn.hidden = !hasPhoto || cleanEvery || reading;
  optionMeta.textContent = `${formatSelect.value === "image/png" ? "PNG" : "JPEG"} · ${
    cleanEvery ? "clean copy" : "clean or original"
  }`;
  cleanHint.textContent = cleanEvery
    ? "On: every download from this tool is re-encoded, so the original file is never offered."
    : "Off: an untouched original can also be downloaded, with all its metadata intact.";
  if (!hasPhoto) setBadge("No photo");
}

/* ------------------------------------------------------------------- import */

function setStatus(text: string): void {
  status.textContent = text;
}

async function loadPhoto(blob: Blob, name: string): Promise<void> {
  if (reading) return;
  reading = true;
  syncUi();
  setStatus("Reading metadata…");
  try {
    if (!blob.size) throw new Error("That file is empty");
    const metadata = parsePhotoMetadata(await blob.arrayBuffer());
    const decoded = await decodeImage(blob);
    try {
      drawPreview(decoded);
      photo = {
        blob,
        name: name || "photo",
        width: decoded.width,
        height: decoded.height,
        metadata,
      };
    } finally {
      decoded.release();
    }

    formatSelect.value =
      blob.type === "image/png" || blob.type === "image/webp" ? "image/png" : "image/jpeg";
    renderMetadata();
    setStatus(
      `${photo.width} × ${photo.height} px · ${formatName(metadata, blob.type)} · ${describeBytes(blob.size)}`,
    );
    const tagCount = metadata.tags.length;
    toast(
      metadata.gps
        ? "Photo carries GPS coordinates"
        : tagCount
          ? `Found ${tagCount} metadata field${tagCount === 1 ? "" : "s"}`
          : "No hidden metadata found",
      metadata.gps ? "warn" : "info",
    );
  } catch (error) {
    setStatus("Could not open that photo");
    toast(error instanceof Error ? error.message : "Could not open that photo", "warn");
  } finally {
    reading = false;
    syncUi();
  }
}

function clearPhoto(): void {
  photo = null;
  view.width = 1;
  view.height = 1;
  stage.classList.remove("has-photo");
  empty.hidden = false;
  fileInput.value = "";
  formatSelect.value = "image/jpeg";
  setBadge("No photo");
  countMeta.textContent = "none";
  summaryText.textContent =
    "Import a photo to see the camera, date and location fields it carries.";
  blocksEl.replaceChildren();
  blocksEl.hidden = true;
  warningEl.hidden = true;
  listEl.replaceChildren();
  listEl.hidden = true;
  noTagsEl.hidden = true;
  unreadableEl.hidden = true;
  setStatus("No photo loaded");
  syncUi();
}

/* ----------------------------------------------------------------- download */

async function downloadClean(): Promise<void> {
  if (!photo || reading) return;
  const format = formatSelect.value === "image/png" ? "image/png" : "image/jpeg";
  downloadBtn.disabled = true;
  const label = downloadBtn.textContent;
  downloadBtn.textContent = "Cleaning…";
  setStatus("Drawing the oriented photo on a fresh canvas…");
  try {
    const decoded = await decodeImage(photo.blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D canvas unavailable");
      if (format === "image/jpeg") {
        // JPEG has no alpha channel; flatten transparency onto white rather
        // than letting the encoder turn it black.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
      const output = await canvasToBlob(canvas, format, format === "image/jpeg" ? 0.92 : undefined);
      downloadBlob(output, cleanFileName(photo.name, format));
      setStatus(
        `Cleaned ${decoded.width} × ${decoded.height} px · ${describeBytes(photo.blob.size)} → ${describeBytes(output.size)}`,
      );
      toast("Clean copy downloaded");
    } finally {
      decoded.release();
    }
  } catch (error) {
    setStatus("Clean download failed");
    toast(error instanceof Error ? error.message : "Clean download failed", "warn");
  } finally {
    downloadBtn.textContent = label;
    syncUi();
  }
}

function downloadOriginal(): void {
  if (!photo || cleanEvery) return;
  downloadBlob(photo.blob, originalFileName(photo.name, photo.blob.type));
  setStatus("Original downloaded · metadata is still attached");
  toast("Original downloaded — metadata is intact", "warn");
}

/* -------------------------------------------------------------------- open */

async function openFile(file: File): Promise<void> {
  if (!file.type.startsWith("image/")) {
    toast("That file is not an image", "warn");
    return;
  }
  await loadPhoto(file, file.name);
}

async function openEditorPhoto(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  if (params.get("from") !== "editor") return;
  setStatus("Opening the current editor photo…");
  try {
    // IndexedDB is the editor's primary autosave; localStorage is its fallback
    // when IndexedDB is blocked or out of quota.
    const project =
      (await loadStoredProject()) ?? (storage ? loadAutosave(storage) : null);
    const source = project?.layers[0]?.source;
    if (!project || !source) {
      setStatus("No photo loaded");
      toast("No editor photo was found — choose one instead", "warn");
      return;
    }
    const response = await fetch(source);
    const raw = await response.blob();
    const mime = raw.type || mimeFromDataUrl(source);
    const blob = raw.type ? raw : new Blob([await raw.arrayBuffer()], { type: mime || "image/jpeg" });
    await loadPhoto(blob, project.name || "photo");
  } catch {
    setStatus("No photo loaded");
    toast("Could not open the editor photo", "warn");
  }
}

/* ------------------------------------------------------------------- events */

importBtn.addEventListener("click", () => fileInput.click());
emptyImport.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) void openFile(file);
  fileInput.value = "";
});
downloadBtn.addEventListener("click", () => void downloadClean());
originalBtn.addEventListener("click", downloadOriginal);
removeBtn.addEventListener("click", clearPhoto);

formatSelect.addEventListener("change", () => {
  syncUi();
});

cleanEveryInput.addEventListener("change", () => {
  cleanEvery = cleanEveryInput.checked;
  const saved = saveCleanOnDownload(storage, cleanEvery);
  syncUi();
  if (!saved) {
    toast("The preference could not be saved; it applies until this tab closes", "warn");
  } else {
    toast(
      cleanEvery
        ? "Every download will be cleaned"
        : "Original downloads are now allowed",
      cleanEvery ? "info" : "warn",
    );
  }
});

/* Drag and drop, and paste, work anywhere on the page. */
let dragDepth = 0;
window.addEventListener("dragenter", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  dragDepth += 1;
  dropzone.hidden = false;
});
window.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
});
window.addEventListener("dragleave", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropzone.hidden = true;
});
window.addEventListener("drop", (event) => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  dragDepth = 0;
  dropzone.hidden = true;
  const file = Array.from(event.dataTransfer.files).find((candidate) =>
    candidate.type.startsWith("image/"),
  );
  if (file) void openFile(file);
});
window.addEventListener("paste", (event) => {
  const file = Array.from(event.clipboardData?.files ?? []).find((candidate) =>
    candidate.type.startsWith("image/"),
  );
  if (file) void openFile(file);
});

/* -------------------------------------------------------------------- theme */

let themeChoice: ThemeChoice = storage ? loadTheme(storage) : "system";

function syncThemeToggle(choice: ThemeChoice, resolved: "dark" | "light"): void {
  const isDark = resolved === "dark";
  const next = isDark ? "light" : "dark";
  themeToggle.setAttribute("aria-checked", String(isDark));
  themeToggle.setAttribute(
    "aria-label",
    choice === "system"
      ? `Theme: following system (${resolved}). Switch to ${next}`
      : `Theme: ${resolved}. Switch to ${next}`,
  );
  themeToggle.title =
    choice === "system"
      ? `Following the system preference (currently ${resolved}) — click to switch to ${next}`
      : `Switch to ${next} theme`;
}

function setTheme(choice: ThemeChoice, announce = false): void {
  themeChoice = choice;
  const resolved = applyTheme(choice);
  syncThemeToggle(choice, resolved);
  if (announce) toast(`Theme · ${choice === "system" ? `System (${resolved})` : resolved === "light" ? "Light" : "Dark"}`);
}

themeToggle.addEventListener("click", () => {
  const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  const next: ThemeChoice = current === "light" ? "dark" : "light";
  if (storage) saveTheme(storage, next);
  setTheme(next, true);
});

/* ------------------------------------------------------------------ offline */

let offlineReady = false;

function paintOfflineBadge(): void {
  if (!offlineReady) return;
  const online = navigator.onLine;
  offlineBadge.hidden = false;
  offlineBadge.classList.toggle("offline", !online);
  offlineBadge.textContent = online ? "Offline ready" : "Offline · cached";
  offlineBadge.title = online
    ? "This page and its assets are cached; it can reopen without a network."
    : "Serving the cached tool. Photos stay in this browser.";
}

function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("online", paintOfflineBadge);
  window.addEventListener("offline", paintOfflineBadge);
  if (navigator.serviceWorker.controller) {
    offlineReady = true;
    paintOfflineBadge();
  }
  const script = import.meta.env.DEV ? "/sw.js?mode=dev" : "/sw.js";
  void navigator.serviceWorker
    .register(script)
    .then(async () => {
      const registration = await navigator.serviceWorker.ready;
      offlineReady = true;
      paintOfflineBadge();
      const urls = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(window.location.origin))
        .concat([
          `${window.location.origin}/metadata.html`,
          `${window.location.origin}/`,
          `${window.location.origin}/index.html`,
        ]);
      registration.active?.postMessage({ type: "CACHE_URLS", urls });
    })
    .catch(() => {
      if (navigator.serviceWorker.controller) {
        offlineReady = true;
        paintOfflineBadge();
      }
    });
}

/* ------------------------------------------------------------------ startup */

// One open group at a time, matching the editor panels.
for (const section of [infoSection, optionsSection]) {
  section.addEventListener("toggle", () => {
    if (!section.open) return;
    const other = section === infoSection ? optionsSection : infoSection;
    if (other.open) other.open = false;
  });
}

cleanEvery = loadCleanOnDownload(storage);
setTheme(themeChoice);
watchSystemTheme(
  () => themeChoice,
  (resolved) => {
    syncThemeToggle("system", resolved);
  },
);
syncUi();
registerServiceWorker();
void openEditorPhoto();
