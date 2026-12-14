/// <reference lib="webworker" />
import { applyEnhance } from "../core/enhance";
import type { EnhanceParams } from "../core/types";

interface EnhanceRequest {
  id: number;
  bitmap: ImageBitmap;
  width: number;
  height: number;
  params: EnhanceParams;
}

interface EnhanceSuccess {
  id: number;
  bitmap: ImageBitmap;
}

interface EnhanceFailure {
  id: number;
  error: string;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
const TILE = 512;
const PAD = 24;

/**
 * Tiled OffscreenCanvas enhancer. Each tile is copied with a small overlap so a
 * future spatial model sees neighbouring pixels; only the core is written back.
 * For the current per-pixel heuristic the overlap is harmless and the seams are
 * exact.
 */
scope.onmessage = (event: MessageEvent<EnhanceRequest>) => {
  const { id, bitmap, width, height, params } = event.data;
  try {
    const source = new OffscreenCanvas(width, height);
    const sourceCtx = source.getContext("2d", { willReadFrequently: true });
    if (!sourceCtx) throw new Error("OffscreenCanvas 2D is unavailable");
    sourceCtx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    for (let ty = 0; ty < height; ty += TILE) {
      for (let tx = 0; tx < width; tx += TILE) {
        const coreW = Math.min(TILE, width - tx);
        const coreH = Math.min(TILE, height - ty);
        const sx = Math.max(0, tx - PAD);
        const sy = Math.max(0, ty - PAD);
        const ex = Math.min(width, tx + coreW + PAD);
        const ey = Math.min(height, ty + coreH + PAD);
        const tw = ex - sx;
        const th = ey - sy;

        const tile = new OffscreenCanvas(tw, th);
        const tileCtx = tile.getContext("2d", { willReadFrequently: true });
        if (!tileCtx) throw new Error("Tile canvas is unavailable");
        tileCtx.drawImage(source, sx, sy, tw, th, 0, 0, tw, th);

        const image = tileCtx.getImageData(0, 0, tw, th);
        applyEnhance(image.data, tw, th, params);
        tileCtx.putImageData(image, 0, 0);

        sourceCtx.drawImage(
          tile,
          tx - sx,
          ty - sy,
          coreW,
          coreH,
          tx,
          ty,
          coreW,
          coreH,
        );
      }
    }

    const out = source.transferToImageBitmap();
    const response: EnhanceSuccess = { id, bitmap: out };
    scope.postMessage(response, [out]);
  } catch (error) {
    const response: EnhanceFailure = {
      id,
      error: error instanceof Error ? error.message : String(error),
    };
    scope.postMessage(response);
  }
};
