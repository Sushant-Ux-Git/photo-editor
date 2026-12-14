import type { Op } from "./types";

export interface Size {
  width: number;
  height: number;
}

/** Predicts the rendered pixel size of a layer without rendering it. */
export function computeLayerSize(width: number, height: number, ops: Op[]): Size {
  let w = Math.max(1, Math.round(width));
  let h = Math.max(1, Math.round(height));

  for (const op of ops) {
    if (op.kind === "rotate") {
      const turns = ((op.quarterTurns % 4) + 4) % 4;
      if (turns % 2 === 1) [w, h] = [h, w];
    } else if (op.kind === "crop") {
      w = Math.max(1, Math.floor(op.rect.w * w));
      h = Math.max(1, Math.floor(op.rect.h * h));
    }
  }

  return { width: w, height: h };
}
