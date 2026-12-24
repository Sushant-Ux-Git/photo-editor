import { describe, expect, it } from "vitest";
import {
  analyzePixels,
  mergeAdjustmentSuggestion,
  suggestEnhancements,
  suggestFromStats,
} from "../src/core/suggest";
import { DEFAULT_ADJUSTMENTS } from "../src/core/types";

type RGB = [number, number, number];

function fromColors(colors: RGB[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(colors.length * 4);
  colors.forEach(([r, g, b], i) => {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  });
  return out;
}

function solid(r: number, g: number, b: number, count = 64): Uint8ClampedArray {
  return fromColors(Array.from({ length: count }, () => [r, g, b] as RGB));
}

function suggestFor(colors: RGB[], max = 4) {
  return suggestEnhancements(fromColors(colors), colors.length, 1, max);
}

describe("analyzePixels", () => {
  it("returns null for empty, short or fully transparent input", () => {
    expect(analyzePixels(new Uint8ClampedArray(0), 0, 0)).toBeNull();
    expect(analyzePixels(new Uint8ClampedArray(4), 10, 10)).toBeNull();
    const transparent = fromColors(Array.from({ length: 64 }, () => [128, 128, 128]));
    for (let i = 3; i < transparent.length; i += 4) transparent[i] = 0;
    expect(analyzePixels(transparent, 64, 1)).toBeNull();
  });

  it("measures a full tonal gradient as balanced", () => {
    const colors = Array.from({ length: 256 }, (_, i) => {
      const v = Math.round(20 + (215 * i) / 255);
      return [v, v, v] as RGB;
    });
    const pixels = fromColors(colors);
    const stats = analyzePixels(pixels, 256, 1);
    expect(stats).not.toBeNull();
    expect(stats!.meanLuma).toBeGreaterThan(0.45);
    expect(stats!.contrast).toBeGreaterThan(0.7);
    expect(stats!.shadowClip).toBe(0);
    expect(stats!.highlightClip).toBe(0);
    expect(suggestEnhancements(pixels, 256, 1)).toEqual([]);
  });

  it("samples large images within a fixed budget", () => {
    const count = 256 * 256;
    const pixels = solid(128, 128, 128, count);
    const stats = analyzePixels(pixels, 256, 256, 500);
    expect(stats).not.toBeNull();
    expect(stats!.samples).toBeLessThanOrEqual(500);
    expect(stats!.samples).toBeGreaterThan(400);
  });
});

describe("smart enhance suggestions", () => {
  it("suggests brightening a dark photo", () => {
    const list = suggestFor(Array.from({ length: 64 }, () => [60, 60, 60] as RGB));
    const exposure = list.find((item) => item.id === "exposure");
    expect(exposure).toBeDefined();
    expect(exposure!.label).toMatch(/^Brighten \+0\.\d{2} EV$/);
    expect(exposure!.apply.type).toBe("adjust");
    if (exposure!.apply.type === "adjust") {
      expect(exposure!.apply.changes.exposure).toBeGreaterThan(0);
    }
  });

  it("suggests darkening an over-bright photo", () => {
    const list = suggestFor(Array.from({ length: 64 }, () => [220, 220, 220] as RGB));
    const exposure = list.find((item) => item.id === "exposure");
    expect(exposure).toBeDefined();
    expect(exposure!.label).toMatch(/^Darken -0\.\d{2} EV$/);
  });

  it("suggests recovering clipped highlights", () => {
    const colors: RGB[] = [];
    for (let i = 0; i < 900; i += 1) colors.push([128, 128, 128]);
    for (let i = 0; i < 100; i += 1) colors.push([255, 255, 255]);
    const list = suggestFor(colors);
    const item = list.find((entry) => entry.id === "highlights");
    expect(item).toBeDefined();
    if (item!.apply.type === "adjust") {
      expect(item!.apply.changes.highlights).toBeLessThan(0);
    }
    expect(item!.label).toMatch(/^Recover highlights -0\.\d{2}$/);
  });

  it("suggests lifting crushed shadows when the rest of the photo is bright", () => {
    const colors: RGB[] = [];
    for (let i = 0; i < 900; i += 1) colors.push([150, 150, 150]);
    for (let i = 0; i < 100; i += 1) colors.push([0, 0, 0]);
    const list = suggestFor(colors);
    const item = list.find((entry) => entry.id === "shadows");
    expect(item).toBeDefined();
    if (item!.apply.type === "adjust") {
      expect(item!.apply.changes.shadows).toBeGreaterThan(0);
    }
  });

  it("suggests contrast for a flat tonal range", () => {
    const colors = Array.from({ length: 64 }, (_, i) => {
      const v = 100 + Math.round((i / 63) * 50);
      return [v, v, v] as RGB;
    });
    const list = suggestFor(colors);
    const item = list.find((entry) => entry.id === "contrast");
    expect(item).toBeDefined();
    if (item!.apply.type === "adjust") {
      expect(item!.apply.changes.contrast).toBeGreaterThan(0);
    }
  });

  it("suggests vibrance for muted colour without inventing a colour cast", () => {
    const colors: RGB[] = [];
    for (let i = 0; i < 64; i += 1) {
      colors.push(i % 2 === 0 ? [150, 130, 120] : [120, 130, 150]);
    }
    const list = suggestFor(colors);
    const item = list.find((entry) => entry.id === "vibrance");
    expect(item).toBeDefined();
    if (item!.apply.type === "adjust") {
      expect(item!.apply.changes.vibrance).toBeGreaterThan(0);
    }
    expect(list.some((entry) => entry.id === "temperature")).toBe(false);
    expect(list.some((entry) => entry.id === "tint")).toBe(false);
  });

  it("skips vibrance for black-and-white photos", () => {
    const list = suggestFor(Array.from({ length: 64 }, () => [60, 60, 60] as RGB));
    expect(list.some((entry) => entry.id === "vibrance")).toBe(false);
  });

  it("suggests cooling a warm cast and warming a cool cast", () => {
    const warm = suggestFor(Array.from({ length: 64 }, () => [150, 125, 115] as RGB));
    const coolDown = warm.find((entry) => entry.id === "temperature");
    expect(coolDown).toBeDefined();
    expect(coolDown!.label).toMatch(/^Cool down -0\.\d{2}$/);
    if (coolDown!.apply.type === "adjust") {
      expect(coolDown!.apply.changes.temperature).toBeLessThan(0);
    }

    const cool = suggestFor(Array.from({ length: 64 }, () => [115, 125, 150] as RGB));
    const warmUp = cool.find((entry) => entry.id === "temperature");
    expect(warmUp).toBeDefined();
    expect(warmUp!.label).toMatch(/^Warm up \+0\.\d{2}$/);
    if (warmUp!.apply.type === "adjust") {
      expect(warmUp!.apply.changes.temperature).toBeGreaterThan(0);
    }
  });

  it("suggests magenta tint for a green cast", () => {
    const list = suggestFor(Array.from({ length: 64 }, () => [128, 148, 128] as RGB));
    const item = list.find((entry) => entry.id === "tint");
    expect(item).toBeDefined();
    if (item!.apply.type === "adjust") {
      expect(item!.apply.changes.tint).toBeGreaterThan(0);
    }
    expect(item!.detail).toMatch(/add magenta/);
  });

  it("caps suggestions and keeps ids unique", () => {
    const colors = Array.from({ length: 64 }, () => [150, 125, 115] as RGB);
    const list = suggestFor(colors, 4);
    expect(list.length).toBeLessThanOrEqual(4);
    expect(new Set(list.map((entry) => entry.id)).size).toBe(list.length);
    expect(suggestFromStats(analyzePixels(fromColors(colors), 64, 1)!, 0)).toEqual([]);
  });

  it("returns a tuned enhance job using the existing worker parameters", () => {
    const colors: RGB[] = [];
    for (let i = 0; i < 200; i += 1) colors.push([128, 128, 128]);
    for (let i = 0; i < 60; i += 1) colors.push([0, 0, 0]);
    for (let i = 0; i < 60; i += 1) colors.push([255, 255, 255]);
    const list = suggestFor(colors);
    const item = list.find((entry) => entry.id === "enhance");
    expect(item).toBeDefined();
    expect(item!.apply.type).toBe("enhance");
    if (item!.apply.type === "enhance") {
      const { strength, shadows, highlights, vibrance } = item!.apply.params;
      expect(strength).toBeGreaterThanOrEqual(0.5);
      expect(strength).toBeLessThanOrEqual(0.75);
      expect(shadows).toBeGreaterThan(0.4);
      expect(highlights).toBeLessThan(-0.4);
      expect(vibrance).toBeGreaterThanOrEqual(0);
    }
    expect(item!.label).toMatch(/^Smart enhance \d+%$/);
  });
});

describe("mergeAdjustmentSuggestion", () => {
  it("adds deltas to current values and clamps to slider limits", () => {
    const current = { ...DEFAULT_ADJUSTMENTS, exposure: 1.9, contrast: 0.45, temperature: -0.9 };
    const next = mergeAdjustmentSuggestion(current, {
      exposure: 0.35,
      contrast: 0.2,
      temperature: -0.35,
      highlights: -0.25,
    });
    expect(next.exposure).toBe(2);
    expect(next.contrast).toBe(0.5);
    expect(next.temperature).toBe(-1);
    expect(next.highlights).toBe(-0.25);
    expect(current.exposure).toBe(1.9);
  });

  it("rounds accumulated values to two decimals", () => {
    const next = mergeAdjustmentSuggestion(DEFAULT_ADJUSTMENTS, { vibrance: 0.15, tint: 0.3 });
    expect(next.vibrance).toBe(0.15);
    expect(next.tint).toBe(0.3);
  });
});
