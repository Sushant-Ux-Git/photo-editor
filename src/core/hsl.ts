import type { HslBandName, HslBands } from "./types";
import { HSL_BANDS } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

/** Perceptual hue centres (degrees) for each mixer band. */
const BAND_HUES: Record<HslBandName, number> = {
  red: 0,
  orange: 30,
  yellow: 60,
  green: 120,
  aqua: 180,
  blue: 240,
  purple: 285,
  magenta: 330,
};

export function isNeutralHsl(bands: HslBands): boolean {
  return HSL_BANDS.every((name) => {
    const band = bands[name];
    return band.hue === 0 && band.saturation === 0 && band.luminance === 0;
  });
}

/**
 * Smooth cosine weighting means a hue near a band edge is shared by the two
 * neighbouring bands instead of snapping, so gradients do not band.
 */
function bandWeights(hue: number): Array<[HslBandName, number]> {
  const weights: Array<[HslBandName, number]> = [];
  let total = 0;

  for (const name of HSL_BANDS) {
    let delta = Math.abs(hue - BAND_HUES[name]);
    if (delta > 180) delta = 360 - delta;
    if (delta >= 90) {
      weights.push([name, 0]);
      continue;
    }
    const w = Math.cos((delta / 90) * (Math.PI / 2));
    weights.push([name, w]);
    total += w;
  }

  if (total > 0) {
    for (const entry of weights) entry[1] /= total;
  }
  return weights;
}

export function applyHsl(pixels: Uint8ClampedArray, bands: HslBands): void {
  if (isNeutralHsl(bands)) return;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] / 255;
    const g = pixels[i + 1] / 255;
    const b = pixels[i + 2] / 255;

    const [h, s, l] = rgbToHsl(r, g, b);
    if (s <= 0.0001) continue;

    const weights = bandWeights(h);
    let hueShift = 0;
    let satShift = 0;
    let lumShift = 0;
    for (const [name, w] of weights) {
      if (w === 0) continue;
      const band = bands[name];
      hueShift += band.hue * w;
      satShift += band.saturation * w;
      lumShift += band.luminance * w;
    }

    const hue = (h + hueShift * 45 + 360) % 360;
    const saturation = clamp(s * (1 + satShift), 0, 1);
    const luminance = clamp(l + lumShift * 0.25, 0, 1);
    const [nr, ng, nb] = hslToRgb(hue, saturation, luminance);

    pixels[i] = nr * 255;
    pixels[i + 1] = ng * 255;
    pixels[i + 2] = nb * 255;
  }
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;

  if (max === min) return [0, 0, l];

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;

  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;

  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) return [l, l, l];

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  // `h` arrives in degrees; hueToRgb expects a 0..1 turn.
  const hue = (((h % 360) + 360) % 360) / 360;

  return [hueToRgb(p, q, hue + 1 / 3), hueToRgb(p, q, hue), hueToRgb(p, q, hue - 1 / 3)];
}

function hueToRgb(p: number, q: number, t: number): number {
  let hue = t;
  if (hue < 0) hue += 1;
  if (hue > 1) hue -= 1;
  if (hue < 1 / 6) return p + (q - p) * 6 * hue;
  if (hue < 1 / 2) return q;
  if (hue < 2 / 3) return p + (q - p) * (2 / 3 - hue) * 6;
  return p;
}
