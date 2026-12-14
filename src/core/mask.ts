import type { Mask } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

/** Returns a width*height alpha map (0..255) or null when there is no mask. */
export function rasterizeMask(
  mask: Mask | undefined,
  width: number,
  height: number,
): Uint8ClampedArray | null {
  if (!mask) return null;

  const alpha = new Uint8ClampedArray(width * height);

  if (mask.kind === "linear") {
    const dx = mask.x2 - mask.x1;
    const dy = mask.y2 - mask.y1;
    const len = dx * dx + dy * dy;
    for (let y = 0; y < height; y += 1) {
      const py = (y + 0.5) / height;
      for (let x = 0; x < width; x += 1) {
        const px = (x + 0.5) / width;
        let t = len > 0 ? ((px - mask.x1) * dx + (py - mask.y1) * dy) / len : 1;
        t = clamp(t, 0, 1);
        alpha[y * width + x] = (mask.invert ? 1 - t : t) * 255;
      }
    }
    return alpha;
  }

  if (mask.kind === "radial") {
    for (let y = 0; y < height; y += 1) {
      const py = (y + 0.5) / height;
      for (let x = 0; x < width; x += 1) {
        const px = (x + 0.5) / width;
        const dx = mask.rx > 0 ? (px - mask.cx) / mask.rx : 1;
        const dy = mask.ry > 0 ? (py - mask.cy) / mask.ry : 1;
        const d = Math.sqrt(dx * dx + dy * dy);
        let value = 1 - smoothstep(0.65, 1, d);
        if (mask.invert) value = 1 - value;
        alpha[y * width + x] = value * 255;
      }
    }
    return alpha;
  }

  // brush: stamp each stroke, newest on top
  for (const stroke of mask.strokes) {
    if (stroke.points.length === 0) continue;
    const radius = Math.max(0.5, stroke.radius * Math.min(width, height));
    const opacity = clamp(stroke.opacity, 0, 1);
    const hardness = clamp(stroke.hardness ?? 0.5, 0, 1);
    const exponent = 1 + hardness * 3;
    const r2 = radius * radius;

    for (const point of stroke.points) {
      const cx = point.x * width;
      const cy = point.y * height;
      const x0 = Math.max(0, Math.floor(cx - radius));
      const x1 = Math.min(width - 1, Math.ceil(cx + radius));
      const y0 = Math.max(0, Math.floor(cy - radius));
      const y1 = Math.min(height - 1, Math.ceil(cy + radius));

      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const d2 = dx * dx + dy * dy;
          if (d2 > r2) continue;
          const falloff = 1 - d2 / r2;
          const stamp = opacity * Math.pow(falloff, exponent);
          const i = y * width + x;
          const previous = alpha[i] / 255;
          const next = stroke.erase
            ? previous * (1 - stamp)
            : 1 - (1 - previous) * (1 - stamp);
          alpha[i] = next * 255;
        }
      }
    }
  }

  if (mask.invert) {
    for (let i = 0; i < alpha.length; i += 1) alpha[i] = 255 - alpha[i];
  }

  return alpha;
}

export function maskIsEmpty(mask: Mask | undefined): boolean {
  if (!mask) return true;
  if (mask.kind === "brush") {
    return mask.strokes.every((stroke) => stroke.points.length === 0);
  }
  return false;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
