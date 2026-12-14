/** Shared bilinear pixel sampling used by the geometric effects. */

export function clampIndex(value: number, size: number): number {
  return value < 0 ? 0 : value >= size ? size - 1 : value;
}

/**
 * Writes the bilinearly sampled RGB of `src` at (x, y) into `out` at `index`.
 * Coordinates outside the image clamp to the nearest edge pixel.
 */
export function sampleBilinear(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  out: Uint8ClampedArray,
  index: number,
): void {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const xa = clampIndex(x0, width);
  const ya = clampIndex(y0, height);
  const x1 = clampIndex(x0 + 1, width);
  const y1 = clampIndex(y0 + 1, height);

  const i00 = (ya * width + xa) * 4;
  const i10 = (ya * width + x1) * 4;
  const i01 = (y1 * width + xa) * 4;
  const i11 = (y1 * width + x1) * 4;

  for (let c = 0; c < 3; c += 1) {
    const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
    const bottom = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
    out[index + c] = top * (1 - fy) + bottom * fy;
  }
  out[index + 3] = src[i00 + 3];
}
