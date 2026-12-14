import type { DistortionParams } from "./types";
import { sampleBilinear } from "./resample";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

const TAU = Math.PI * 2;

/**
 * Local geometric distortion: swirl, bulge/pinch and ripple inside a circle.
 *
 * The centre is normalized 0..1 across the image and the radius is relative to
 * the shorter side, so the same settings look identical in the preview and in
 * a full-resolution export. Pure (no DOM) so it can be unit-tested in Node.
 */
export function applyDistortion(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  params: DistortionParams,
): void {
  const strength = clamp(params.strength, -1, 1);
  if (Math.abs(strength) < 0.0001 || width < 2 || height < 2) return;

  const cx = clamp(params.cx, 0, 1) * width;
  const cy = clamp(params.cy, 0, 1) * height;
  const radius = clamp(params.radius, 0.01, 1) * Math.min(width, height);
  if (radius < 1) return;

  const falloff = clamp(params.falloff, 0, 1);
  const frequency = clamp(params.frequency, 0.5, 24);
  const src = new Uint8ClampedArray(pixels);

  // Only touch pixels inside the circle.
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));
  const radiusSq = radius * radius;

  for (let y = y0; y <= y1; y += 1) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cx;
      const distSq = dx * dx + dy * dy;
      if (distSq > radiusSq) continue;

      const dist = Math.sqrt(distSq);
      const t = dist / radius;
      // 1 at the centre, 0 at the rim; sharper as falloff approaches 0.
      const profile = Math.pow(1 - t, 0.35 + falloff * 3.65);

      let sx = x;
      let sy = y;

      if (params.kind === "swirl") {
        const angle = strength * TAU * profile;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        sx = cx + dx * cos - dy * sin;
        sy = cy + dx * sin + dy * cos;
      } else if (params.kind === "bulge") {
        // Positive = bulge (samples nearer the centre), negative = pinch.
        const exponent = Math.max(0.25, 1 + strength * 1.5 * profile);
        const moved = Math.pow(t, exponent) / (t || 1);
        sx = cx + dx * moved;
        sy = cy + dy * moved;
      } else {
        const wave = Math.sin(t * frequency * TAU) * profile * (1 - t);
        const offset = strength * radius * 0.16 * wave;
        const scale = dist > 0 ? (dist + offset) / dist : 1;
        sx = cx + dx * scale;
        sy = cy + dy * scale;
      }

      sampleBilinear(src, width, height, sx, sy, pixels, (y * width + x) * 4);
    }
  }
}
