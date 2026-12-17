import { hslToRgb, rgbToHsl } from "./hsl";
import type { WheelParams } from "./types";

/** A strength of zero is a true no-op, not a canvas round-trip. */
export function isNeutralWheel(params: WheelParams): boolean {
  return !(params.strength > 0.0001);
}

/** Shortest signed distance from `from` to `to`, always within -180..180. */
export function hueDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

/**
 * Steers every coloured pixel's hue toward `params.hue` by `params.strength`.
 *
 * The wheel is a pure hue control: saturation and lightness are preserved, so
 * the tonal shape of the photo never changes. Grey pixels carry no hue and are
 * left alone, which keeps black-and-white images untouched.
 */
export function applyWheel(pixels: Uint8ClampedArray, params: WheelParams): void {
  if (isNeutralWheel(params)) return;

  const strength = Math.min(1, Math.max(0, params.strength));
  const target = ((params.hue % 360) + 360) % 360;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] / 255;
    const g = pixels[i + 1] / 255;
    const b = pixels[i + 2] / 255;

    const [h, s, l] = rgbToHsl(r, g, b);
    if (s <= 0.0001) continue;

    const hue = (h + hueDelta(h, target) * strength + 360) % 360;
    const [nr, ng, nb] = hslToRgb(hue, s, l);

    pixels[i] = nr * 255;
    pixels[i + 1] = ng * 255;
    pixels[i + 2] = nb * 255;
  }
}
