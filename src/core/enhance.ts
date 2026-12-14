import type { EnhanceParams } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

const luma = (r: number, g: number, b: number): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Local, model-free enhancement used by both the main-thread fallback and the
 * tiled worker. It opens shadows, recovers highlights, adds a little midtone
 * contrast and lifts muted colour. The same signature can later be fed by a
 * licensed ONNX model without changing the worker/tile plumbing.
 */
export function applyEnhance(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  params: EnhanceParams,
): void {
  const strength = clamp(params.strength, 0, 1);
  if (strength <= 0.001 || width < 1 || height < 1) return;

  const shadows = clamp(params.shadows, -1, 1);
  const highlights = clamp(params.highlights, -1, 1);
  const vibrance = clamp(params.vibrance, -1, 1);
  const contrast = 1 + 0.22 * strength;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] / 255;
    const g = pixels[i + 1] / 255;
    const b = pixels[i + 2] / 255;
    const l = luma(r, g, b);

    // Shadow lift and highlight recovery are strongest at their own end.
    const tone =
      shadows * (1 - l) * (1 - l) * 0.35 +
      highlights * l * l * 0.3;

    let nr = (r + tone - 0.5) * contrast + 0.5;
    let ng = (g + tone - 0.5) * contrast + 0.5;
    let nb = (b + tone - 0.5) * contrast + 0.5;

    const maxc = Math.max(nr, ng, nb);
    const minc = Math.min(nr, ng, nb);
    const chroma = maxc - minc;
    const sat = 1 + vibrance * strength * (1 - chroma);
    const nl = luma(nr, ng, nb);
    nr = nl + (nr - nl) * sat;
    ng = nl + (ng - nl) * sat;
    nb = nl + (nb - nl) * sat;

    pixels[i] = clamp(nr, 0, 1) * 255;
    pixels[i + 1] = clamp(ng, 0, 1) * 255;
    pixels[i + 2] = clamp(nb, 0, 1) * 255;
  }
}
