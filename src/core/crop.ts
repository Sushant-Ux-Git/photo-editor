export interface Point {
  x: number;
  y: number;
}

export interface Selection {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const CROP_RATIOS: ReadonlyArray<{ id: string; label: string; ratio: number | null }> = [
  { id: "free", label: "Free", ratio: null },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:4", label: "3:4", ratio: 3 / 4 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "2:3", label: "2:3", ratio: 2 / 3 },
];

/**
 * Builds a selection from a drag origin to a free point, optionally locked to
 * an aspect ratio (width / height). The result always stays inside the canvas.
 */
export function constrainSelection(
  origin: Point,
  point: Point,
  ratio: number | null,
  maxW: number,
  maxH: number,
): Selection {
  const dirX = point.x >= origin.x ? 1 : -1;
  const dirY = point.y >= origin.y ? 1 : -1;

  let w = Math.abs(point.x - origin.x);
  let h = Math.abs(point.y - origin.y);

  if (ratio) {
    // follow whichever dimension the pointer moved furthest in
    if (w / Math.max(h, 1e-6) >= ratio) h = w / ratio;
    else w = h * ratio;
  }

  w = Math.max(w, 1);
  h = Math.max(h, 1);

  const availW = dirX > 0 ? maxW - origin.x : origin.x;
  const availH = dirY > 0 ? maxH - origin.y : origin.y;

  if (w > availW) {
    w = Math.max(availW, 0);
    if (ratio) h = Math.min(h, w / ratio);
  }
  if (h > availH) {
    h = Math.max(availH, 0);
    if (ratio) w = Math.min(w, h * ratio);
  }

  return {
    x: dirX > 0 ? origin.x : origin.x - w,
    y: dirY > 0 ? origin.y : origin.y - h,
    w,
    h,
  };
}

/** Largest selection with the given ratio, centred on the canvas. */
export function centeredSelection(ratio: number, maxW: number, maxH: number): Selection {
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  return { x: (maxW - w) / 2, y: (maxH - h) / 2, w, h };
}
