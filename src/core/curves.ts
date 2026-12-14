import type { CurveChannel, CurveChannels, CurvePoint } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export const CURVE_CHANNELS: CurveChannel[] = ["rgb", "r", "g", "b"];

export function curveLabel(channel: CurveChannel): string {
  return channel === "rgb" ? "RGB" : channel.toUpperCase();
}

/** Sorts, clamps and de-duplicates control points. */
export function normalizeCurve(points: CurvePoint[]): CurvePoint[] {
  const clean = points
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);

  const out: CurvePoint[] = [];
  for (const point of clean) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - point.x) < 1e-4) out[out.length - 1] = point;
    else out.push(point);
  }
  return out;
}

/**
 * Monotone cubic (Fritsch–Carlson) interpolation sampled into a 256-entry LUT.
 * Monotone tangents stop the curve from overshooting past the control points.
 */
export function buildCurveLut(points: CurvePoint[]): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256);
  const pts = normalizeCurve(points);

  if (pts.length < 2) {
    for (let i = 0; i < 256; i += 1) lut[i] = i;
    return lut;
  }

  const n = pts.length;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const dx: number[] = [];
  const slopes: number[] = [];

  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = xs[i + 1] - xs[i];
    slopes[i] = dx[i] > 0 ? (ys[i + 1] - ys[i]) / dx[i] : 0;
  }

  const tangents = new Array<number>(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangents[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]);
    }
  }

  for (let i = 0; i < 256; i += 1) {
    const x = i / 255;
    let k = 0;
    while (k < n - 2 && x > xs[k + 1]) k += 1;

    let y: number;
    if (x <= xs[0]) {
      y = ys[0];
    } else if (x >= xs[n - 1]) {
      y = ys[n - 1];
    } else {
      const h = dx[k];
      const t = (x - xs[k]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      y = h00 * ys[k] + h10 * h * tangents[k] + h01 * ys[k + 1] + h11 * h * tangents[k + 1];
    }

    lut[i] = clamp(y, 0, 1) * 255;
  }

  return lut;
}

export function isIdentityLut(lut: Uint8ClampedArray): boolean {
  for (let i = 0; i < 256; i += 1) {
    if (Math.abs(lut[i] - i) > 0.5) return false;
  }
  return true;
}

export function isIdentityCurve(points: CurvePoint[]): boolean {
  return isIdentityLut(buildCurveLut(points));
}

export function isIdentityCurves(channels: CurveChannels): boolean {
  return CURVE_CHANNELS.every((channel) => isIdentityCurve(channels[channel]));
}

export function applyCurves(pixels: Uint8ClampedArray, channels: CurveChannels): void {
  if (isIdentityCurves(channels)) return;

  const rgb = buildCurveLut(channels.rgb);
  const r = buildCurveLut(channels.r);
  const g = buildCurveLut(channels.g);
  const b = buildCurveLut(channels.b);

  const rgbIdentity = isIdentityLut(rgb);
  const rIdentity = isIdentityLut(r);
  const gIdentity = isIdentityLut(g);
  const bIdentity = isIdentityLut(b);

  for (let i = 0; i < pixels.length; i += 4) {
    let rv = pixels[i];
    let gv = pixels[i + 1];
    let bv = pixels[i + 2];

    if (!rgbIdentity) {
      rv = rgb[rv];
      gv = rgb[gv];
      bv = rgb[bv];
    }
    if (!rIdentity) rv = r[rv];
    if (!gIdentity) gv = g[gv];
    if (!bIdentity) bv = b[bv];

    pixels[i] = rv;
    pixels[i + 1] = gv;
    pixels[i + 2] = bv;
  }
}

/** 64-bin luminance histogram, normalised to 0..1 for drawing. */
export function luminanceHistogram(
  pixels: Uint8ClampedArray,
  bins = 64,
): Float32Array {
  const hist = new Float32Array(bins);
  let max = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const luma =
      (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(luma * bins)));
    hist[bin] += 1;
    if (hist[bin] > max) max = hist[bin];
  }
  if (max > 0) {
    for (let i = 0; i < bins; i += 1) hist[i] /= max;
  }
  return hist;
}
