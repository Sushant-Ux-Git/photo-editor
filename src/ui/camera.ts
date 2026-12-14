/* In-editor document camera.
 *
 * The ribbon's camera button opens a native camera preview. Capturing hands the
 * frame to the original scanner core, shows the cropped/enhanced page for
 * review, and only then replaces the editor's photo. If a camera is missing or
 * blocked the same dialog can take a photo from the file picker, which also
 * makes the feature testable in a headless browser.
 */

import { scanDocument, type RgbaImage, type ScanResult } from "../core/scanner";

export interface CameraScan {
  dataUrl: string;
  width: number;
  height: number;
  name: string;
  detected: boolean;
}

type AcceptHandler = (scan: CameraScan) => void;
type CameraState = "closed" | "starting" | "live" | "processing" | "review" | "error";

const dialog = document.querySelector<HTMLDialogElement>("#cameraDialog")!;
const stage = document.querySelector<HTMLDivElement>("#cameraStage")!;
const video = document.querySelector<HTMLVideoElement>("#cameraVideo")!;
const shot = document.querySelector<HTMLCanvasElement>("#cameraShot")!;
const message = document.querySelector<HTMLDivElement>("#cameraMessage")!;
const processing = document.querySelector<HTMLDivElement>("#cameraProcessing")!;
const meta = document.querySelector<HTMLParagraphElement>("#cameraMeta")!;
const liveControls = document.querySelector<HTMLDivElement>("#cameraLive")!;
const reviewControls = document.querySelector<HTMLDivElement>("#cameraReview")!;
const switchBtn = document.querySelector<HTMLButtonElement>("#cameraSwitch")!;
const useFileBtn = document.querySelector<HTMLButtonElement>("#cameraUseFile")!;
const captureBtn = document.querySelector<HTMLButtonElement>("#cameraCapture")!;
const retakeBtn = document.querySelector<HTMLButtonElement>("#cameraRetake")!;
const acceptBtn = document.querySelector<HTMLButtonElement>("#cameraAccept")!;
const closeBtn = document.querySelector<HTMLButtonElement>("#cameraClose")!;
const fileInput = document.querySelector<HTMLInputElement>("#cameraFile")!;

const MAX_SOURCE_SIDE = 3200;
const DEFAULT_META =
  "Everything runs on this device. If the camera is blocked, use a photo instead.";

let stream: MediaStream | null = null;
let facingMode: "environment" | "user" = "environment";
let acceptHandler: AcceptHandler | null = null;
let review: ScanResult | null = null;
let busy = false;
let cameraRun = 0;
let workRun = 0;

function setState(state: CameraState): void {
  stage.dataset.state = state;
}

function setMessage(text: string | null): void {
  message.hidden = text === null;
  if (text !== null) message.textContent = text;
}

function setBusy(value: boolean): void {
  busy = value;
  captureBtn.disabled = value || stream === null;
  retakeBtn.disabled = value;
  acceptBtn.disabled = value || review === null;
  useFileBtn.disabled = value;
  switchBtn.disabled = value;
}

function stopStream(): void {
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  video.pause();
  video.srcObject = null;
}

function resetPreview(): void {
  review = null;
  shot.hidden = true;
  video.hidden = false;
  processing.hidden = true;
  liveControls.hidden = false;
  reviewControls.hidden = true;
  switchBtn.hidden = true;
  setMessage(null);
  setState("closed");
  meta.textContent = DEFAULT_META;
  setBusy(false);
}

function cameraErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access is blocked. Allow camera permission in this browser, or use a photo instead.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No camera was found on this device. Use a photo instead.";
    case "NotReadableError":
    case "TrackStartError":
      return "The camera is busy in another app. Close that app, or use a photo instead.";
    case "OverconstrainedError":
      return "This camera cannot provide a usable video stream. Use a photo instead.";
    default:
      return "The camera could not start. Use a photo instead.";
  }
}

function showCameraError(error: unknown): void {
  stopStream();
  setState("error");
  video.hidden = true;
  setMessage(cameraErrorMessage(error));
  meta.textContent = "You can still choose a photo with “Use a photo”.";
  liveControls.hidden = false;
  reviewControls.hidden = true;
  switchBtn.hidden = true;
  processing.hidden = true;
  captureBtn.disabled = true;
  setBusy(false);
}

function waitForVideo(): Promise<void> {
  if (video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      video.removeEventListener("loadedmetadata", finish);
      video.removeEventListener("canplay", finish);
      resolve();
    };
    video.addEventListener("loadedmetadata", finish);
    video.addEventListener("canplay", finish);
    window.setTimeout(finish, 2500);
  });
}

async function updateSwitchVisibility(): Promise<void> {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras = devices.filter((device) => device.kind === "videoinput");
    if (stream) switchBtn.hidden = cameras.length < 2;
  } catch {
    // Enumerating is optional; a hidden switch leaves the back camera in use.
  }
}

async function startCamera(): Promise<void> {
  const run = ++cameraRun;
  stopStream();
  resetPreview();
  setState("starting");
  setMessage("Starting camera…");
  meta.textContent =
    "Your browser may ask for camera permission. Nothing is uploaded.";
  processing.hidden = true;
  captureBtn.disabled = true;

  if (!navigator.mediaDevices?.getUserMedia) {
    showCameraError(new DOMException("Camera API unavailable", "NotFoundError"));
    return;
  }

  try {
    let nextStream: MediaStream;
    try {
      nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
        },
      });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      if (name !== "OverconstrainedError" && name !== "TypeError") throw error;
      nextStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }

    if (run !== cameraRun || !dialog.open) {
      for (const track of nextStream.getTracks()) track.stop();
      return;
    }

    stream = nextStream;
    video.srcObject = nextStream;
    video.hidden = false;
    await video.play().catch(() => undefined);
    await waitForVideo();

    if (run !== cameraRun || !dialog.open) {
      stopStream();
      return;
    }
    if (video.videoWidth === 0) {
      showCameraError(new DOMException("No video frames", "NotReadableError"));
      return;
    }

    setState("live");
    setMessage(null);
    captureBtn.disabled = false;
    meta.textContent = "Hold the whole page inside the frame, then tap Capture.";
    void updateSwitchVisibility();
  } catch (error) {
    if (run !== cameraRun) return;
    showCameraError(error);
  }
}

function canvasWithin(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const scale = Math.min(1, MAX_SOURCE_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas 2D is unavailable");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function drawReview(result: ScanResult): void {
  shot.width = result.image.width;
  shot.height = result.image.height;
  const context = shot.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const pixels = context.createImageData(result.image.width, result.image.height);
  pixels.data.set(result.image.data);
  context.putImageData(pixels, 0, 0);
  shot.hidden = false;
  video.hidden = true;
  processing.hidden = true;
  review = result;
  liveControls.hidden = true;
  reviewControls.hidden = false;
  switchBtn.hidden = true;
  setState("review");
  setMessage(null);
  meta.textContent = result.detected
    ? `Page edges found · ${result.image.width} × ${result.image.height} px · ${result.scale.toFixed(1)}× upscale`
    : `No clear page edge found · kept the frame · ${result.image.width} × ${result.image.height} px`;
  setBusy(false);
  acceptBtn.focus();
}

async function processFrame(source: RgbaImage): Promise<void> {
  if (!dialog.open) return;
  const run = ++workRun;
  busy = true;
  setState("processing");
  processing.hidden = false;
  setMessage(null);
  captureBtn.disabled = true;
  useFileBtn.disabled = true;
  acceptBtn.disabled = true;
  retakeBtn.disabled = true;
  meta.textContent = "Finding the page edges, straightening the page and sharpening the text…";

  await nextPaint();
  if (run !== workRun || !dialog.open) return;

  try {
    const result = scanDocument(source);
    if (run !== workRun || !dialog.open) return;
    drawReview(result);
  } catch (error) {
    if (run !== workRun) return;
    setState("error");
    processing.hidden = true;
    video.hidden = true;
    setMessage("The photo could not be processed. Try again or choose another photo.");
    meta.textContent = error instanceof Error ? error.message : String(error);
    liveControls.hidden = false;
    reviewControls.hidden = true;
    setBusy(false);
  }
}

async function capture(): Promise<void> {
  if (busy || !stream) return;
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (width < 2 || height < 2) {
    setMessage("The camera has not produced a frame yet. Wait a moment, then capture.");
    return;
  }

  busy = true;
  captureBtn.disabled = true;
  stopStream();
  try {
    const canvas = canvasWithin(video, width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas 2D is unavailable");
    const data = context.getImageData(0, 0, canvas.width, canvas.height);
    await processFrame({ width: canvas.width, height: canvas.height, data: data.data });
  } catch (error) {
    busy = false;
    showCameraError(error);
  }
}

function decodeFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode that image"));
    };
    image.src = url;
  });
}

async function useFile(file: File | undefined): Promise<void> {
  if (!file) return;
  fileInput.value = "";
  stopStream();
  busy = true;
  setState("processing");
  processing.hidden = false;
  setMessage(null);
  liveControls.hidden = false;
  reviewControls.hidden = true;
  captureBtn.disabled = true;
  useFileBtn.disabled = true;
  meta.textContent = "Preparing the photo…";

  try {
    const img = await decodeFile(file);
    if (!dialog.open) return;
    const canvas = canvasWithin(img, img.naturalWidth, img.naturalHeight);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas 2D is unavailable");
    const data = context.getImageData(0, 0, canvas.width, canvas.height);
    busy = false;
    await processFrame({ width: canvas.width, height: canvas.height, data: data.data });
  } catch (error) {
    busy = false;
    setState("error");
    processing.hidden = true;
    setMessage("That photo could not be opened. Try another image.");
    meta.textContent = error instanceof Error ? error.message : String(error);
    useFileBtn.disabled = false;
  }
}

function accept(): void {
  if (!review || busy) return;
  const dataUrl = shot.toDataURL("image/jpeg", 0.93);
  const result: CameraScan = {
    dataUrl,
    width: review.image.width,
    height: review.image.height,
    name: "scanned-document",
    detected: review.detected,
  };
  const handler = acceptHandler;
  acceptHandler = null;
  dialog.close();
  handler?.(result);
}

function retake(): void {
  review = null;
  shot.hidden = true;
  processing.hidden = true;
  reviewControls.hidden = true;
  liveControls.hidden = false;
  meta.textContent = DEFAULT_META;
  void startCamera();
}

function close(): void {
  if (dialog.open) dialog.close();
}

function cleanup(): void {
  cameraRun += 1;
  workRun += 1;
  stopStream();
  acceptHandler = null;
  resetPreview();
}

closeBtn.addEventListener("click", close);
captureBtn.addEventListener("click", () => void capture());
retakeBtn.addEventListener("click", retake);
acceptBtn.addEventListener("click", accept);
useFileBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => void useFile(fileInput.files?.[0]));
switchBtn.addEventListener("click", () => {
  facingMode = facingMode === "environment" ? "user" : "environment";
  void startCamera();
});
dialog.addEventListener("close", cleanup);

export function openCameraScan(accept: AcceptHandler): void {
  acceptHandler = accept;
  if (dialog.open) dialog.close();
  resetPreview();
  dialog.showModal();
  void startCamera();
}
