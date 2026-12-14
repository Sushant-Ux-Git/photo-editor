import { describe, expect, it } from "vitest";
import {
  detectDocument,
  enhanceDocument,
  insetQuad,
  orderQuad,
  scanDocument,
  warpDocument,
  type Point,
  type Quad,
  type RgbaImage,
} from "../src/core/scanner";

function image(width: number, height: number, rgb: [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function inside(quad: Quad, x: number, y: number): boolean {
  let result = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const a = quad[i];
    const b = quad[j];
    if (a.y > y !== b.y > y) {
      const crossX = ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x;
      if (x < crossX) result = !result;
    }
  }
  return result;
}

/** Paints a bright, slightly perspective page with dark text lines. */
function pagePhoto(width = 400, height = 300): RgbaImage {
  const photo = image(width, height, [26, 28, 34]);
  const page: Quad = [
    { x: 78, y: 48 },
    { x: 330, y: 38 },
    { x: 352, y: 252 },
    { x: 62, y: 258 },
  ];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!inside(page, x + 0.5, y + 0.5)) continue;
      const i = (y * width + x) * 4;
      const noise = ((x * 13 + y * 7) % 7) - 3;
      photo.data[i] = 238 + noise;
      photo.data[i + 1] = 237 + noise;
      photo.data[i + 2] = 232 + noise;
    }
  }

  for (let line = 0; line < 9; line += 1) {
    const t = 0.18 + line * 0.075;
    const y = Math.round(48 + t * (252 - 48));
    const left = Math.round(95 + (line % 3) * 4);
    const right = Math.round(320 - (line % 4) * 12);
    for (let yy = y; yy < y + 7; yy += 1) {
      for (let x = left; x < right; x += 1) {
        if (!inside(page, x, yy)) continue;
        const i = (yy * width + x) * 4;
        photo.data[i] = 40;
        photo.data[i + 1] = 42;
        photo.data[i + 2] = 48;
      }
    }
  }
  return photo;
}

function near(actual: Point, expected: Point, tolerance: number): boolean {
  return Math.hypot(actual.x - expected.x, actual.y - expected.y) <= tolerance;
}

describe("document detection", () => {
  it("finds a page photographed against a dark desk", () => {
    const photo = pagePhoto();
    const detection = detectDocument(photo);
    expect(detection.detected).toBe(true);
    expect(detection.confidence).toBeGreaterThan(0.35);
    const expected = [
      { x: 78, y: 48 },
      { x: 330, y: 38 },
      { x: 352, y: 252 },
      { x: 62, y: 258 },
    ];
    for (let i = 0; i < 4; i += 1) {
      expect(near(detection.corners[i], expected[i], 26)).toBe(true);
    }
  });

  it("falls back to an inset rectangle when there are no page edges", () => {
    const detection = detectDocument(image(200, 120, [120, 120, 120]));
    expect(detection.detected).toBe(false);
    expect(detection.corners).toEqual(insetQuad(200, 120));
  });
});

describe("orderQuad", () => {
  it("starts at the top-left and keeps the page sides in order", () => {
    const points: Point[] = [
      { x: 90, y: 80 },
      { x: 10, y: 10 },
      { x: 10, y: 80 },
      { x: 90, y: 10 },
    ];
    expect(orderQuad(points)).toEqual([
      { x: 10, y: 10 },
      { x: 90, y: 10 },
      { x: 90, y: 80 },
      { x: 10, y: 80 },
    ]);
  });
});

describe("warpDocument", () => {
  it("maps the page rectangle onto the destination without mirroring", () => {
    const source = image(100, 80, [0, 0, 0]);
    for (let y = 0; y < 80; y += 1) {
      for (let x = 0; x < 100; x += 1) {
        const i = (y * 100 + x) * 4;
        const red = x < 50;
        source.data[i] = red ? 230 : 20;
        source.data[i + 1] = 40;
        source.data[i + 2] = red ? 40 : 220;
      }
    }
    const quad: Quad = [
      { x: 0, y: 0 },
      { x: 99, y: 0 },
      { x: 99, y: 79 },
      { x: 0, y: 79 },
    ];
    const result = warpDocument(source, quad, 40, 30);
    const left = (15 * 40 + 6) * 4;
    const right = (15 * 40 + 33) * 4;
    expect(result.data[left]).toBeGreaterThan(180);
    expect(result.data[right + 2]).toBeGreaterThan(180);
    expect(result.data[left + 2]).toBeLessThan(100);
  });
});

describe("enhanceDocument", () => {
  it("evens a shadow across the page and keeps dark text dark", () => {
    const width = 120;
    const height = 80;
    const photo = image(width, height, [255, 255, 255]);
    for (let y = 0; y < height; y += 1) {
      const shade = 150 + (y / height) * 80;
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        photo.data[i] = shade;
        photo.data[i + 1] = shade;
        photo.data[i + 2] = shade;
      }
    }
    for (let y = 30; y < 50; y += 1) {
      for (let x = 20; x < 100; x += 1) {
        const i = (y * width + x) * 4;
        photo.data[i] = 45;
        photo.data[i + 1] = 45;
        photo.data[i + 2] = 45;
      }
    }
    const beforeTop = photo.data[(5 * width + 60) * 4];
    const beforeBottom = photo.data[(74 * width + 60) * 4];
    const result = enhanceDocument(photo);
    const afterTop = result.data[(5 * width + 60) * 4];
    const afterBottom = result.data[(74 * width + 60) * 4];
    const text = result.data[(40 * width + 60) * 4];
    expect(afterTop).toBeGreaterThan(beforeTop + 20);
    expect(Math.abs(afterTop - afterBottom)).toBeLessThan(Math.abs(beforeTop - beforeBottom));
    expect(text).toBeLessThan(120);
  });
});

describe("scanDocument", () => {
  it("crops the page, upscales it and marks the detection", () => {
    const result = scanDocument(pagePhoto(300, 240), { maxSide: 900 });
    expect(result.detected).toBe(true);
    expect(result.scale).toBeGreaterThan(1);
    expect(Math.max(result.image.width, result.image.height)).toBeGreaterThan(600);
    expect(result.image.data.length).toBe(result.image.width * result.image.height * 4);
  });
});
