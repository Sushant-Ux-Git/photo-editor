import { applyEnhance } from "./enhance";
import type { EnhanceParams } from "./types";

interface Pending {
  resolve: (bitmap: ImageBitmap) => void;
  reject: (error: Error) => void;
  timer: number;
}

interface WorkerReply {
  id: number;
  bitmap?: ImageBitmap;
  error?: string;
}

const TILE = 512;
let worker: Worker | null = null;
let counter = 0;
const pending = new Map<number, Pending>();

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function canUseWorker(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  );
}

function failAll(message: string): void {
  for (const entry of pending.values()) {
    window.clearTimeout(entry.timer);
    entry.reject(new Error(message));
  }
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../workers/enhance.worker.ts", import.meta.url), {
    type: "module",
    name: "photo-editor-enhance",
  });
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const { id, bitmap, error } = event.data;
    const entry = pending.get(id);
    if (!entry) {
      bitmap?.close();
      return;
    }
    pending.delete(id);
    window.clearTimeout(entry.timer);
    if (bitmap) entry.resolve(bitmap);
    else entry.reject(new Error(error || "Enhance worker returned no image"));
  };
  worker.onerror = (event) => {
    failAll(event.message || "Enhance worker failed");
  };
  return worker;
}

/**
 * Enhances a canvas in a worker with OffscreenCanvas tiles. Falls back to the
 * same tiled heuristic on the main thread when workers are unavailable, so the
 * edit still works (and still works offline).
 */
export async function enhanceCanvas(
  source: HTMLCanvasElement,
  params: EnhanceParams,
): Promise<HTMLCanvasElement> {
  if (params.strength <= 0.001) return source;
  if (!canUseWorker()) return enhanceTiledOnMainThread(source, params);

  const width = source.width;
  const height = source.height;
  try {
    const bitmap = await createImageBitmap(source);
    const result = await new Promise<ImageBitmap>((resolve, reject) => {
      const id = (counter += 1);
      const timer = window.setTimeout(() => {
        pending.delete(id);
        reject(new Error("Enhance timed out"));
      }, 30000);
      pending.set(id, { resolve, reject, timer });
      getWorker().postMessage({ id, bitmap, width, height, params }, [bitmap]);
    });

    const out = makeCanvas(width, height);
    const ctx = out.getContext("2d");
    if (!ctx) {
      result.close();
      return enhanceTiledOnMainThread(source, params);
    }
    ctx.drawImage(result, 0, 0);
    result.close();
    return out;
  } catch {
    return enhanceTiledOnMainThread(source, params);
  }
}

function enhanceTiledOnMainThread(
  source: HTMLCanvasElement,
  params: EnhanceParams,
): HTMLCanvasElement {
  const width = source.width;
  const height = source.height;
  const out = makeCanvas(width, height);
  const ctx = out.getContext("2d", { willReadFrequently: true });
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0);

  for (let ty = 0; ty < height; ty += TILE) {
    for (let tx = 0; tx < width; tx += TILE) {
      const tw = Math.min(TILE, width - tx);
      const th = Math.min(TILE, height - ty);
      const image = ctx.getImageData(tx, ty, tw, th);
      applyEnhance(image.data, tw, th, params);
      ctx.putImageData(image, tx, ty);
    }
  }
  return out;
}

/**
 * Starts the worker once so its script is fetched while online, then stops it.
 * This lets the offline shell cache the worker asset even if the user has not
 * applied an enhancement yet.
 */
export function warmEnhanceWorker(): Promise<void> {
  if (!canUseWorker()) return Promise.resolve();
  try {
    getWorker();
  } catch {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.setTimeout(() => {
      if (pending.size === 0) {
        worker?.terminate();
        worker = null;
      }
      resolve();
    }, 700);
  });
}
