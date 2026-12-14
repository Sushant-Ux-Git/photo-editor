import { describe, expect, it } from "vitest";
import { applyEnhance } from "../src/core/enhance";
import { DEFAULT_ENHANCE, type EnhanceParams } from "../src/core/types";

const params = (overrides: Partial<EnhanceParams> = {}): EnhanceParams => ({
  ...DEFAULT_ENHANCE,
  ...overrides,
});

const pixel = (r: number, g: number, b: number) => Uint8ClampedArray.from([r, g, b, 255]);

describe("applyEnhance", () => {
  it("is a byte-exact no-op at zero strength", () => {
    const p = pixel(17, 120, 231);
    const before = new Uint8ClampedArray(p);
    applyEnhance(p, 1, 1, params({ strength: 0 }));
    expect([...p]).toEqual([...before]);
  });

  it("opens shadows more than midtones", () => {
    const dark = pixel(30, 30, 30);
    const mid = pixel(128, 128, 128);
    applyEnhance(dark, 1, 1, params());
    applyEnhance(mid, 1, 1, params());
    expect(dark[0]).toBeGreaterThan(38);
    expect(mid[0]).toBeGreaterThan(126);
    expect(dark[0] - 30).toBeGreaterThan(mid[0] - 128);
  });

  it("recovers highlights without crushing them", () => {
    const bright = pixel(235, 235, 235);
    applyEnhance(bright, 1, 1, params());
    expect(bright[0]).toBeLessThan(235);
    expect(bright[0]).toBeGreaterThan(210);
  });

  it("lifts muted colour without clipping", () => {
    const muted = pixel(120, 130, 110);
    const before = Math.max(...muted.slice(0, 3)) - Math.min(...muted.slice(0, 3));
    applyEnhance(muted, 1, 1, params({ vibrance: 0.8 }));
    const after = Math.max(...muted.slice(0, 3)) - Math.min(...muted.slice(0, 3));
    expect(after).toBeGreaterThan(before);
    expect(muted[3]).toBe(255);
  });

  it("is deterministic for identical tiles", () => {
    const a = pixel(64, 96, 128);
    const b = pixel(64, 96, 128);
    applyEnhance(a, 1, 1, params());
    applyEnhance(b, 1, 1, params());
    expect([...a]).toEqual([...b]);
  });

  it("handles a multi-pixel buffer and ignores alpha", () => {
    const p = Uint8ClampedArray.from([10, 20, 30, 40, 200, 210, 220, 128]);
    applyEnhance(p, 2, 1, params());
    expect(p[3]).toBe(40);
    expect(p[7]).toBe(128);
    expect(p[0]).toBeGreaterThan(10);
    expect(p[4]).toBeLessThan(200);
  });
});
