import type { Op } from "./types";

export interface ParsedLut {
  title: string;
  size: number;
  dimensionality: 1 | 3;
  /** RGB bytes, 0..255, red fastest for 3D */
  data: Uint8Array;
}

export type LutOp = Extract<Op, { kind: "lut" }>;

const MAX_SIZE = 64;

export function parseCube(text: string): ParsedLut {
  let title = "Untitled LUT";
  let size = 0;
  let dimensionality: 1 | 3 | 0 = 0;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const values: number[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const [keyword, ...rest] = line.split(/\s+/);
    const key = keyword.toUpperCase();

    if (key === "TITLE") {
      title = line.slice(keyword.length).replace(/^"|"$/g, "").trim() || title;
    } else if (key === "LUT_3D_SIZE") {
      size = Number(rest[0]);
      dimensionality = 3;
    } else if (key === "LUT_1D_SIZE") {
      size = Number(rest[0]);
      dimensionality = 1;
    } else if (key === "DOMAIN_MIN") {
      domainMin = rest.slice(0, 3).map(Number);
    } else if (key === "DOMAIN_MAX") {
      domainMax = rest.slice(0, 3).map(Number);
    } else if (/^[-+.\d]/.test(keyword)) {
      const r = Number(keyword);
      const g = Number(rest[0]);
      const b = Number(rest[1]);
      if (![r, g, b].every(Number.isFinite)) throw new Error("LUT contains an invalid row");
      values.push(r, g, b);
    }
  }

  if (dimensionality === 0 || !Number.isFinite(size)) {
    throw new Error("Not a .cube LUT (no LUT_1D_SIZE or LUT_3D_SIZE)");
  }
  if (size < 2 || size > MAX_SIZE) {
    throw new Error(`Unsupported LUT size ${size} (allowed 2–${MAX_SIZE})`);
  }

  const expected = dimensionality === 3 ? size * size * size * 3 : size * 3;
  if (values.length !== expected) {
    throw new Error(`LUT has ${values.length / 3} rows, expected ${expected / 3}`);
  }

  const data = new Uint8Array(expected);
  for (let c = 0; c < 3; c += 1) {
    const min = Number.isFinite(domainMin[c]) ? domainMin[c] : 0;
    const max = Number.isFinite(domainMax[c]) ? domainMax[c] : 1;
    const span = max - min || 1;
    for (let i = 0; i < expected / 3; i += 1) {
      const v = (values[i * 3 + c] - min) / span;
      data[i * 3 + c] = Math.max(0, Math.min(1, v)) * 255;
    }
  }

  return { title, size, dimensionality, data };
}

export function encodeLutData(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 4096;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export function decodeLutData(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sampleChannel(data: Uint8Array, index: number, channel: number): number {
  return data[index * 3 + channel];
}

/** Trilinear (3D) or linear (1D) lookup with strength blending. */
export function applyLut(
  pixels: Uint8ClampedArray,
  op: Pick<LutOp, "size" | "dimensionality" | "data" | "strength">,
): void {
  const strength = Math.max(0, Math.min(1, op.strength));
  if (strength <= 0) return;

  let data: Uint8Array;
  try {
    data = decodeLutData(op.data);
  } catch {
    return;
  }

  const n = op.size;
  const expected = op.dimensionality === 3 ? n * n * n * 3 : n * 3;
  if (n < 2 || data.length !== expected) return;

  const maxIndex = n - 1;

  if (op.dimensionality === 1) {
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        const t = (pixels[i + c] / 255) * maxIndex;
        const i0 = Math.floor(t);
        const i1 = Math.min(maxIndex, i0 + 1);
        const f = t - i0;
        const value =
          sampleChannel(data, i0, c) * (1 - f) + sampleChannel(data, i1, c) * f;
        pixels[i + c] = pixels[i + c] + (value - pixels[i + c]) * strength;
      }
    }
    return;
  }

  const index = (r: number, g: number, b: number) => (b * n + g) * n + r;

  for (let i = 0; i < pixels.length; i += 4) {
    const rf = (pixels[i] / 255) * maxIndex;
    const gf = (pixels[i + 1] / 255) * maxIndex;
    const bf = (pixels[i + 2] / 255) * maxIndex;

    const r0 = Math.floor(rf);
    const g0 = Math.floor(gf);
    const b0 = Math.floor(bf);
    const r1 = Math.min(maxIndex, r0 + 1);
    const g1 = Math.min(maxIndex, g0 + 1);
    const b1 = Math.min(maxIndex, b0 + 1);
    const fr = rf - r0;
    const fg = gf - g0;
    const fb = bf - b0;

    for (let c = 0; c < 3; c += 1) {
      const c000 = sampleChannel(data, index(r0, g0, b0), c);
      const c100 = sampleChannel(data, index(r1, g0, b0), c);
      const c010 = sampleChannel(data, index(r0, g1, b0), c);
      const c110 = sampleChannel(data, index(r1, g1, b0), c);
      const c001 = sampleChannel(data, index(r0, g0, b1), c);
      const c101 = sampleChannel(data, index(r1, g0, b1), c);
      const c011 = sampleChannel(data, index(r0, g1, b1), c);
      const c111 = sampleChannel(data, index(r1, g1, b1), c);

      const c00 = c000 + (c100 - c000) * fr;
      const c10 = c010 + (c110 - c010) * fr;
      const c01 = c001 + (c101 - c001) * fr;
      const c11 = c011 + (c111 - c011) * fr;
      const c0 = c00 + (c10 - c00) * fg;
      const c1 = c01 + (c11 - c01) * fg;
      const value = c0 + (c1 - c0) * fb;

      pixels[i + c] = pixels[i + c] + (value - pixels[i + c]) * strength;
    }
  }
}
