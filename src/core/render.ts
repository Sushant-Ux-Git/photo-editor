import { applyAdjustments, isNeutralAdjustments } from "./adjust";
import { applyBalance, isNeutralBalance } from "./balance";
import { applyCurves, isIdentityCurves } from "./curves";
import { applyDistortion } from "./distort";
import { enhanceCanvas } from "./enhance-runner";
import { applyFilter } from "./filters";
import { applyHsl, isNeutralHsl } from "./hsl";
import { applyLut } from "./lut";
import { rasterizeMask } from "./mask";
import type { Mask, Layer, Op, Project } from "./types";
import { applyWheel, isNeutralWheel } from "./wheel";
import { applyWobble } from "./wobble";

const imageCache = new Map<string, HTMLImageElement>();

export function loadImage(source: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(source);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      imageCache.set(source, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error("Could not decode image"));
    img.src = source;
  });
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  return ctx;
}

/** Runs a pixel effect on a copy of the source and optionally masks it. */
function pixelPass(
  source: HTMLCanvasElement,
  effect: (data: Uint8ClampedArray, w: number, h: number) => void,
  mask?: Mask,
): HTMLCanvasElement {
  const w = source.width;
  const h = source.height;
  const out = makeCanvas(w, h);
  const ctx = context(out);
  ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, w, h);

  const alpha = rasterizeMask(mask, w, h);
  const before = alpha ? new Uint8ClampedArray(image.data) : null;

  effect(image.data, w, h);

  if (alpha && before) {
    for (let i = 0, p = 0; i < image.data.length; i += 4, p += 1) {
      const a = alpha[p] / 255;
      if (a >= 1) continue;
      if (a <= 0) {
        image.data[i] = before[i];
        image.data[i + 1] = before[i + 1];
        image.data[i + 2] = before[i + 2];
        continue;
      }
      for (let c = 0; c < 3; c += 1) {
        image.data[i + c] = before[i + c] + (image.data[i + c] - before[i + c]) * a;
      }
    }
  }

  ctx.putImageData(image, 0, 0);
  return out;
}

async function applyOp(source: HTMLCanvasElement, op: Op): Promise<HTMLCanvasElement> {
  const w = source.width;
  const h = source.height;
  const mask = "mask" in op ? op.mask : undefined;

  switch (op.kind) {
    case "rotate": {
      const turns = ((op.quarterTurns % 4) + 4) % 4;
      if (turns === 0) return source;
      const swap = turns % 2 === 1;
      const out = makeCanvas(swap ? h : w, swap ? w : h);
      const ctx = context(out);
      ctx.translate(out.width / 2, out.height / 2);
      ctx.rotate((Math.PI / 2) * turns);
      ctx.drawImage(source, -w / 2, -h / 2);
      return out;
    }
    case "flip": {
      const out = makeCanvas(w, h);
      const ctx = context(out);
      if (op.axis === "horizontal") {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      } else {
        ctx.translate(0, h);
        ctx.scale(1, -1);
      }
      ctx.drawImage(source, 0, 0);
      return out;
    }
    case "crop": {
      const x = Math.floor(op.rect.x * w);
      const y = Math.floor(op.rect.y * h);
      const cw = Math.max(1, Math.floor(op.rect.w * w));
      const ch = Math.max(1, Math.floor(op.rect.h * h));
      const out = makeCanvas(cw, ch);
      context(out).drawImage(source, x, y, cw, ch, 0, 0, cw, ch);
      return out;
    }
    case "adjust": {
      // neutral params are a true no-op, not a canvas round-trip
      if (isNeutralAdjustments(op.params) && !mask) return source;
      return pixelPass(source, (data, pw, ph) => applyAdjustments(data, op.params, pw, ph), mask);
    }
    case "curves": {
      if (isIdentityCurves(op.channels) && !mask) return source;
      return pixelPass(source, (data) => applyCurves(data, op.channels), mask);
    }
    case "hsl": {
      if (isNeutralHsl(op.bands) && !mask) return source;
      return pixelPass(source, (data) => applyHsl(data, op.bands), mask);
    }
    case "balance": {
      if (isNeutralBalance(op.params) && !mask) return source;
      return pixelPass(source, (data) => applyBalance(data, op.params), mask);
    }
    case "wheel": {
      if (isNeutralWheel(op.params) && !mask) return source;
      return pixelPass(source, (data) => applyWheel(data, op.params), mask);
    }
    case "lut": {
      if (op.strength <= 0 && !mask) return source;
      return pixelPass(source, (data) => applyLut(data, op), mask);
    }
    case "wobble": {
      const out = makeCanvas(w, h);
      const ctx = context(out);
      ctx.drawImage(source, 0, 0);
      const image = ctx.getImageData(0, 0, w, h);
      applyWobble(image.data, w, h, op.params);
      ctx.putImageData(image, 0, 0);
      return out;
    }
    case "distortion": {
      if (Math.abs(op.params.strength) < 0.0001) return source;
      const out = makeCanvas(w, h);
      const ctx = context(out);
      ctx.drawImage(source, 0, 0);
      const image = ctx.getImageData(0, 0, w, h);
      applyDistortion(image.data, w, h, op.params);
      ctx.putImageData(image, 0, 0);
      return out;
    }
    case "enhance": {
      if (op.params.strength <= 0.001) return source;
      return enhanceCanvas(source, op.params);
    }
    case "filter": {
      // zero intensity is a true no-op, not a canvas round-trip
      if (op.intensity <= 0 && !mask) return source;
      return pixelPass(
        source,
        (data, pw, ph) =>
          applyFilter(data, pw, ph, op.preset, op.intensity, op.recipe),
        mask,
      );
    }
  }
}

export async function renderLayer(
  img: HTMLImageElement,
  layer: Layer,
  scale = 1,
): Promise<HTMLCanvasElement> {
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  let canvas = makeCanvas(width, height);
  const ctx = context(canvas);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);

  for (const op of layer.ops) {
    canvas = await applyOp(canvas, op);
  }
  return canvas;
}

/**
 * Renders the project. `maxDimension` caps the preview size for interactive
 * work; exports call it without a cap to get full resolution.
 */
export async function renderProject(
  project: Project,
  maxDimension?: number,
): Promise<HTMLCanvasElement | null> {
  const visible = project.layers.filter((layer) => layer.visible);
  if (visible.length === 0) return null;

  const rendered: Array<{ canvas: HTMLCanvasElement; opacity: number }> = [];
  for (const layer of visible) {
    const img = await loadImage(layer.source);
    const natural = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = maxDimension ? Math.min(1, maxDimension / natural) : 1;
    rendered.push({ canvas: await renderLayer(img, layer, scale), opacity: layer.opacity });
  }

  const base = rendered[0].canvas;
  const out = makeCanvas(base.width, base.height);
  const ctx = context(out);
  for (const { canvas, opacity } of rendered) {
    ctx.globalAlpha = opacity;
    ctx.drawImage(canvas, 0, 0);
  }
  ctx.globalAlpha = 1;
  return out;
}
