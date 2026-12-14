import { sampleBilinear } from "./resample";
import type { WobbleParams } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

/**
 * Wobble: displaces pixels with two perpendicular sine fields, so rows ripple
 * horizontally and columns ripple vertically. Amplitude is relative to the
 * shorter side. Pure (no DOM) so it can be unit-tested in Node.
 */
export function applyWobble(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  params: WobbleParams,
): void {
  const amplitude = clamp(params.amplitude, 0, 0.25) * Math.min(width, height);
  const frequency = clamp(params.frequency, 0.1, 20);
  if (amplitude < 0.5 || width < 2 || height < 2) return;

  const src = new Uint8ClampedArray(pixels);
  const tau = Math.PI * 2;

  // shift applied to whole rows (varies with y) and whole columns (varies with x)
  const rowShift = new Float32Array(height);
  const colShift = new Float32Array(width);
  for (let y = 0; y < height; y += 1) {
    rowShift[y] = amplitude * Math.sin((tau * frequency * y) / height);
  }
  for (let x = 0; x < width; x += 1) {
    colShift[x] = amplitude * Math.sin((tau * frequency * x) / width);
  }

  for (let y = 0; y < height; y += 1) {
    const dy = rowShift[y];
    for (let x = 0; x < width; x += 1) {
      const sx = x + dy;
      const sy = y + colShift[x];
      sampleBilinear(src, width, height, sx, sy, pixels, (y * width + x) * 4);
    }
  }
}


