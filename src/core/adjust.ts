import type { AdjustmentParams } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export function isNeutralAdjustments(p: AdjustmentParams): boolean {
  return (
    p.exposure === 0 &&
    p.contrast === 0 &&
    p.saturation === 0 &&
    p.vibrance === 0 &&
    p.temperature === 0 &&
    p.tint === 0 &&
    p.highlights === 0 &&
    p.shadows === 0 &&
    p.whites === 0 &&
    p.blacks === 0 &&
    p.clarity === 0 &&
    p.sharpness === 0 &&
    p.grain === 0 &&
    p.vignette === 0
  );
}

/**
 * Applies colour adjustments in place to an RGBA buffer.
 * Pure (no DOM) so it can be unit-tested in Node.
 */
export function applyAdjustments(
  pixels: Uint8ClampedArray,
  params: AdjustmentParams,
  width: number,
  height: number,
): void {
  if (isNeutralAdjustments(params)) return;

  const exposure = Math.pow(2, clamp(params.exposure, -2, 2));
  const contrast = 1 + clamp(params.contrast, -0.5, 0.5);
  const saturation = 1 + clamp(params.saturation, -1, 1);
  const vibrance = clamp(params.vibrance, -1, 1);
  const temperature = clamp(params.temperature, -1, 1);
  const tint = clamp(params.tint, -1, 1);

  const rMul = exposure * (1 + 0.25 * temperature) * (1 + 0.12 * tint);
  const gMul = exposure * (1 - 0.12 * tint);
  const bMul = exposure * (1 - 0.25 * temperature) * (1 + 0.12 * tint);

  const tone = hasToneTrim(params) ? buildToneLut(params) : null;
  const vignette = clamp(params.vignette, -1, 1);
  const grain = clamp(params.grain, 0, 1);
  const grainScale = grain * 90;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxDist = Math.sqrt(cx * cx + cy * cy) || 1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      let r = pixels[i];
      let g = pixels[i + 1];
      let b = pixels[i + 2];

      if (tone) {
        r = tone[r];
        g = tone[g];
        b = tone[b];
      }

      r *= rMul;
      g *= gMul;
      b *= bMul;

      r = (r - 128) * contrast + 128;
      g = (g - 128) * contrast + 128;
      b = (b - 128) * contrast + 128;

      let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = luma + (r - luma) * saturation;
      g = luma + (g - luma) * saturation;
      b = luma + (b - luma) * saturation;

      if (vibrance !== 0) {
        const hue = r > g ? (r > b ? r : b) : g > b ? g : b;
        const low = r < g ? (r < b ? r : b) : g < b ? g : b;
        const current = hue > 0 ? (hue - low) / hue : 0;
        const boost = 1 + vibrance * (1 - current) * 0.9;
        luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = luma + (r - luma) * boost;
        g = luma + (g - luma) * boost;
        b = luma + (b - luma) * boost;
      }

      if (vignette !== 0) {
        const dx = x - cx;
        const dy = y - cy;
        const d = Math.sqrt(dx * dx + dy * dy) / maxDist;
        const t = smoothstep(0.55, 1, d);
        const factor =
          vignette > 0 ? 1 - vignette * t * 0.85 : 1 + -vignette * t * 0.5;
        r *= factor;
        g *= factor;
        b *= factor;
      }

      if (grainScale > 0) {
        const n = (noise(x, y) - 0.5) * grainScale;
        r += n;
        g += n;
        b += n;
      }

      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
    }
  }

  const clarity = clamp(params.clarity, -1, 1);
  if (clarity !== 0 && width > 4 && height > 4) {
    const radius = Math.max(1, Math.min(12, Math.round(Math.min(width, height) * 0.012)));
    localContrast(pixels, width, height, radius, clarity * 0.6);
  }

  const amount = clamp(params.sharpness, 0, 1);
  if (amount > 0 && width > 2 && height > 2) {
    unsharpMask(pixels, width, height, amount);
  }
}

function hasToneTrim(p: AdjustmentParams): boolean {
  return p.highlights !== 0 || p.shadows !== 0 || p.whites !== 0 || p.blacks !== 0;
}

/** 0..255 tone remap for highlights/shadows/whites/blacks. */
function buildToneLut(p: AdjustmentParams): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256);
  const shadows = clamp(p.shadows, -1, 1);
  const highlights = clamp(p.highlights, -1, 1);
  const whites = clamp(p.whites, -1, 1);
  const blacks = clamp(p.blacks, -1, 1);

  for (let i = 0; i < 256; i += 1) {
    let x = i / 255;
    x += shadows * 0.32 * (1 - x) * (1 - x);
    x += highlights * 0.32 * x * x;
    const whiteW = Math.pow(x, 6);
    x += whites * 0.3 * whiteW;
    const blackW = Math.pow(1 - x, 6);
    x += blacks * 0.3 * blackW;
    lut[i] = clamp(x, 0, 1) * 255;
  }
  return lut;
}

/** 3x3 unsharp mask: out = v + amount * (v - boxBlur(v)) */
function unsharpMask(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
): void {
  const copy = new Uint8ClampedArray(pixels);
  const idx = (x: number, y: number) => (y * width + x) * 4;

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = idx(x, y);
      for (let c = 0; c < 3; c += 1) {
        const blur =
          (copy[idx(x - 1, y - 1) + c] +
            copy[idx(x, y - 1) + c] +
            copy[idx(x + 1, y - 1) + c] +
            copy[idx(x - 1, y) + c] +
            copy[idx(x, y) + c] +
            copy[idx(x + 1, y) + c] +
            copy[idx(x - 1, y + 1) + c] +
            copy[idx(x, y + 1) + c] +
            copy[idx(x + 1, y + 1) + c]) /
          9;
        pixels[i + c] = copy[i + c] + amount * (copy[i + c] - blur);
      }
    }
  }
}

/** Large-radius unsharp mask used for clarity (midtone local contrast). */
function localContrast(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  amount: number,
): void {
  const blurred = new Float32Array(width * height * 3);
  const temp = new Float32Array(width * height * 3);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const o = (y * width + x) * 3;
      blurred[o] = pixels[i];
      blurred[o + 1] = pixels[i + 1];
      blurred[o + 2] = pixels[i + 2];
    }
  }

  boxBlur3(blurred, temp, width, height, radius, 3);

  for (let i = 0, o = 0; i < pixels.length; i += 4, o += 3) {
    for (let c = 0; c < 3; c += 1) {
      pixels[i + c] = pixels[i + c] + amount * (pixels[i + c] - blurred[o + c]);
    }
  }
}

/** Separable box blur over an interleaved 3-channel float buffer. */
function boxBlur3(
  src: Float32Array,
  temp: Float32Array,
  width: number,
  height: number,
  radius: number,
  channels: number,
): void {
  const norm = 1 / (radius * 2 + 1);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const base = (y * width + x) * channels;
      const start = Math.max(0, x - radius);
      const end = Math.min(width - 1, x + radius);
      for (let c = 0; c < channels; c += 1) {
        let sum = 0;
        for (let sx = start; sx <= end; sx += 1) sum += src[(y * width + sx) * channels + c];
        temp[base + c] = sum * norm;
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    const start = Math.max(0, y - radius);
    const end = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x += 1) {
      const base = (y * width + x) * channels;
      for (let c = 0; c < channels; c += 1) {
        let sum = 0;
        for (let sy = start; sy <= end; sy += 1) sum += temp[(sy * width + x) * channels + c];
        src[base + c] = sum * norm;
      }
    }
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic hash noise in 0..1, stable across renders. */
function noise(x: number, y: number): number {
  let h = x * 374761393 + y * 668265263;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}
