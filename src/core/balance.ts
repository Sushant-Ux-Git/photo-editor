import type { BalanceParams } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

const SCALE = 55;

export function isNeutralBalance(params: BalanceParams): boolean {
  const zero = (axis: { cr: number; mg: number; yb: number }) =>
    axis.cr === 0 && axis.mg === 0 && axis.yb === 0;
  return zero(params.shadows) && zero(params.midtones) && zero(params.highlights);
}

/** Per-pixel weighting of the three tonal ranges (sums to 1). */
export function toneWeights(luma: number): [number, number, number] {
  const t = clamp(luma, 0, 1);
  const shadows = clamp(1 - t / 0.5, 0, 1);
  const highlights = clamp((t - 0.5) / 0.5, 0, 1);
  const midtones = clamp(1 - shadows - highlights, 0, 1);
  return [shadows, midtones, highlights];
}

export function applyBalance(pixels: Uint8ClampedArray, params: BalanceParams): void {
  if (isNeutralBalance(params)) return;
  const { shadows, midtones, highlights, preserveLuminosity } = params;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];

    const [wS, wM, wH] = toneWeights((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255);

    let nr = r + (shadows.cr * wS + midtones.cr * wM + highlights.cr * wH) * SCALE;
    let ng = g + (shadows.mg * wS + midtones.mg * wM + highlights.mg * wH) * SCALE;
    let nb = b + (shadows.yb * wS + midtones.yb * wM + highlights.yb * wH) * SCALE;

    if (preserveLuminosity) {
      const before = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const after = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
      const delta = before - after;
      nr += delta;
      ng += delta;
      nb += delta;
    }

    pixels[i] = nr;
    pixels[i + 1] = ng;
    pixels[i + 2] = nb;
  }
}
