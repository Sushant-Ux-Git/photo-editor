import { describe, expect, it } from "vitest";
import { applyAdjustments } from "../src/core/adjust";
import { centeredSelection, constrainSelection } from "../src/core/crop";
import { FILTER_PRESETS, applyFilter } from "../src/core/filters";
import { History } from "../src/core/history";
import { applyDistortion } from "../src/core/distort";
import { applyWobble } from "../src/core/wobble";
import { applyWheel, hueDelta, isNeutralWheel } from "../src/core/wheel";
import { hslToRgb, rgbToHsl } from "../src/core/hsl";
import {
  AUTOSAVE_KEY,
  autosave,
  clearAutosave,
  createProject,
  loadAutosave,
  parseProject,
  serializeProject,
  type StorageLike,
} from "../src/core/project";
import { DEFAULT_ADJUSTMENTS } from "../src/core/types";

const params = (overrides: Partial<typeof DEFAULT_ADJUSTMENTS>) => ({
  ...DEFAULT_ADJUSTMENTS,
  ...overrides,
});

const pixel = (r: number, g: number, b: number) => Uint8ClampedArray.from([r, g, b, 255]);

describe("applyAdjustments", () => {
  it("raises luminance with positive exposure", () => {
    const p = pixel(100, 100, 100);
    applyAdjustments(p, params({ exposure: 1 }), 1, 1);
    expect(p[0]).toBeGreaterThan(190);
    expect(p[1]).toBe(p[0]);
  });

  it("leaves pixels untouched at neutral settings", () => {
    const p = pixel(17, 120, 231);
    applyAdjustments(p, params({}), 1, 1);
    expect([...p]).toEqual([17, 120, 231, 255]);
  });

  it("desaturates to grey at -1", () => {
    const p = pixel(200, 40, 10);
    applyAdjustments(p, params({ saturation: -1 }), 1, 1);
    expect(Math.abs(p[0] - p[1])).toBeLessThanOrEqual(1);
    expect(Math.abs(p[1] - p[2])).toBeLessThanOrEqual(1);
  });

  it("pushes tones apart with positive contrast", () => {
    const dark = pixel(100, 100, 100);
    const light = pixel(160, 160, 160);
    applyAdjustments(dark, params({ contrast: 0.4 }), 1, 1);
    applyAdjustments(light, params({ contrast: 0.4 }), 1, 1);
    expect(dark[0]).toBeLessThan(100);
    expect(light[0]).toBeGreaterThan(160);
  });

  it("warms with positive temperature and cools with negative", () => {
    const warm = pixel(128, 128, 128);
    const cool = pixel(128, 128, 128);
    applyAdjustments(warm, params({ temperature: 1 }), 1, 1);
    applyAdjustments(cool, params({ temperature: -1 }), 1, 1);
    expect(warm[0]).toBeGreaterThan(128);
    expect(warm[2]).toBeLessThan(128);
    expect(cool[0]).toBeLessThan(128);
    expect(cool[2]).toBeGreaterThan(128);
  });

  it("does not change a flat image when sharpening", () => {
    const flat = new Uint8ClampedArray(4 * 3 * 3).fill(90);
    applyAdjustments(flat, params({ sharpness: 1 }), 3, 3);
    for (let i = 0; i < flat.length; i += 4) {
      expect(flat[i]).toBe(90);
    }
  });

  it("increases local contrast at an edge when sharpening", () => {
    // 5x1 row: dark | dark | edge | light | light (needs >=3 px in both axes, so use 5x3)
    const w = 5;
    const h = 3;
    const p = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = x < 2 ? 60 : 180;
        const i = (y * w + x) * 4;
        p[i] = p[i + 1] = p[i + 2] = v;
        p[i + 3] = 255;
      }
    }
    applyAdjustments(p, params({ sharpness: 1 }), w, h);
    // edge sits between x=1 (60) and x=2 (180); sample the pixels either side
    const left = p[(1 * w + 1) * 4];
    const right = p[(1 * w + 2) * 4];
    expect(left).toBeLessThan(60);
    expect(right).toBeGreaterThan(180);
  });
});

describe("History", () => {
  it("undoes and redoes", () => {
    const h = new History({ n: 0 });
    h.push({ n: 1 });
    h.push({ n: 2 });
    expect(h.current.n).toBe(2);
    expect(h.undo()?.n).toBe(1);
    expect(h.undo()?.n).toBe(0);
    expect(h.undo()).toBeNull();
    expect(h.redo()?.n).toBe(1);
    expect(h.canRedo).toBe(true);
  });

  it("clears the redo branch after a new edit", () => {
    const h = new History({ n: 0 });
    h.push({ n: 1 });
    h.undo();
    h.push({ n: 9 });
    expect(h.canRedo).toBe(false);
    expect(h.current.n).toBe(9);
  });

  it("respects its limit", () => {
    const h = new History({ n: 0 }, 2);
    h.push({ n: 1 });
    h.push({ n: 2 });
    h.push({ n: 3 });
    expect(h.depth).toBe(2);
    expect(h.undo()?.n).toBe(2);
    expect(h.undo()?.n).toBe(1);
    expect(h.undo()).toBeNull();
  });

  it("does not leak references", () => {
    const initial = { n: 0 };
    const h = new History(initial);
    initial.n = 99;
    expect(h.current.n).toBe(0);
  });
});

describe("project persistence", () => {
  const source = "data:image/png;base64,iVBORw0KGgo=";

  it("round-trips through JSON", () => {
    const project = createProject(source, 4, 3, "shot");
    project.layers[0].ops.push({ id: "op1", kind: "rotate", quarterTurns: 1 });
    const parsed = parseProject(serializeProject(project));
    expect(parsed.name).toBe("shot");
    expect(parsed.layers[0].ops).toHaveLength(1);
    expect(parsed.layers[0].source).toBe(source);
  });

  it("rejects an unsupported version", () => {
    expect(() => parseProject(JSON.stringify({ version: 2 }))).toThrow(/version/i);
  });

  it("rejects a layer that is not a data URL", () => {
    const bad = {
      version: 1,
      name: "x",
      activeLayerId: "a",
      width: 1,
      height: 1,
      layers: [{ id: "a", name: "L", source: "https://example.com/a.png", ops: [] }],
    };
    expect(() => parseProject(JSON.stringify(bad))).toThrow(/data:/i);
  });

  it("autosaves and restores", () => {
    const store = memoryStorage();
    const project = createProject(source, 2, 2, "auto");
    expect(autosave(project, store)).toBe(true);
    expect(store.getItem(AUTOSAVE_KEY)).toBeTruthy();
    expect(loadAutosave(store)?.name).toBe("auto");
  });

  it("returns null for a corrupt autosave", () => {
    const store = memoryStorage();
    store.setItem(AUTOSAVE_KEY, "{not json");
    expect(loadAutosave(store)).toBeNull();
  });

  it("clears the autosave on remove", () => {
    const store = memoryStorage();
    const project = createProject(source, 2, 2, "gone");
    autosave(project, store);
    clearAutosave(store);
    expect(store.getItem(AUTOSAVE_KEY)).toBeNull();
    expect(loadAutosave(store)).toBeNull();
  });
});

describe("filter presets", () => {
  const solid = (w: number, h: number, r: number, g: number, b: number) => {
    const p = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < p.length; i += 4) {
      p[i] = r;
      p[i + 1] = g;
      p[i + 2] = b;
      p[i + 3] = 255;
    }
    return p;
  };

  it("ships the requested built-in looks", () => {
    const names = FILTER_PRESETS.map((preset) => preset.name);
    expect(names).toContain("Bright");
    expect(names).toContain("Vivid");
    expect(names).toContain("Solar Flare");
    expect(names.length).toBeGreaterThanOrEqual(6);
  });

  it("is a no-op at zero intensity", () => {
    const p = solid(1, 1, 90, 120, 60);
    const before = [...p];
    applyFilter(p, 1, 1, "vivid", 0);
    expect([...p]).toEqual(before);
  });

  it("brightens with the Bright look", () => {
    const p = solid(1, 1, 90, 90, 90);
    applyFilter(p, 1, 1, "bright", 1);
    expect(p[0]).toBeGreaterThan(90);
  });

  it("boosts colour with Vivid", () => {
    const p = solid(1, 1, 110, 90, 70);
    applyFilter(p, 1, 1, "vivid", 1);
    expect(p[0]).toBeGreaterThan(110);
    expect(p[2]).toBeLessThan(70);
  });

  it("removes colour with Mono", () => {
    const p = solid(1, 1, 200, 60, 20);
    applyFilter(p, 1, 1, "mono", 1);
    expect(Math.abs(p[0] - p[1])).toBeLessThanOrEqual(1);
    expect(Math.abs(p[1] - p[2])).toBeLessThanOrEqual(1);
  });

  it("puts the Solar Flare glow strongest in the top-right", () => {
    const w = 40;
    const h = 40;
    const p = solid(w, h, 110, 110, 110);
    applyFilter(p, w, h, "solar", 1);
    const sum = (x: number, y: number) => {
      const i = (y * w + x) * 4;
      return p[i] + p[i + 1] + p[i + 2];
    };
    expect(sum(w - 3, 3)).toBeGreaterThan(sum(3, h - 3));
  });

  it("ignores unknown presets", () => {
    const p = solid(1, 1, 10, 20, 30);
    const before = [...p];
    applyFilter(p, 1, 1, "does-not-exist", 1);
    expect([...p]).toEqual(before);
  });

  it("blends half strength between the original and the full look", () => {
    const full = solid(1, 1, 80, 80, 80);
    applyFilter(full, 1, 1, "bright", 1);
    const half = solid(1, 1, 80, 80, 80);
    applyFilter(half, 1, 1, "bright", 0.5);
    expect(half[0]).toBeGreaterThan(80);
    expect(half[0]).toBeLessThan(full[0]);
  });
});

describe("applyWobble", () => {
  const flat = (w: number, h: number, value = 90) => {
    const p = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < p.length; i += 4) {
      p[i] = p[i + 1] = p[i + 2] = value;
      p[i + 3] = 255;
    }
    return p;
  };

  it("does nothing at zero amplitude", () => {
    const p = flat(8, 8);
    const before = [...p];
    applyWobble(p, 8, 8, { amplitude: 0, frequency: 4 });
    expect([...p]).toEqual(before);
  });

  it("keeps a flat image flat", () => {
    const p = flat(16, 16, 120);
    applyWobble(p, 16, 16, { amplitude: 0.1, frequency: 2 });
    for (let i = 0; i < p.length; i += 4) {
      expect(p[i]).toBe(120);
    }
  });

  it("displaces pixels on a hard edge", () => {
    const w = 24;
    const h = 12;
    const p = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const v = x < w / 2 ? 0 : 255;
        p[i] = p[i + 1] = p[i + 2] = v;
        p[i + 3] = 255;
      }
    }
    const before = [...p];
    applyWobble(p, w, h, { amplitude: 0.15, frequency: 3 });
    expect(p.length).toBe(before.length);
    expect([...p]).not.toEqual(before);
  });
});

describe("applyDistortion", () => {
  const gradient = (w: number, h: number) => {
    const p = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        p[i] = (x * 9) % 256;
        p[i + 1] = (y * 13) % 256;
        p[i + 2] = ((x + y) * 5) % 256;
        p[i + 3] = 255;
      }
    }
    return p;
  };

  const base = {
    cx: 0.5,
    cy: 0.5,
    radius: 0.5,
    frequency: 4,
    falloff: 0.5,
  } as const;

  it("does nothing at zero intensity", () => {
    const p = gradient(16, 16);
    const before = [...p];
    applyDistortion(p, 16, 16, { ...base, kind: "swirl", strength: 0 });
    expect([...p]).toEqual(before);
  });

  it("keeps a flat image flat for every effect", () => {
    for (const kind of ["swirl", "bulge", "ripple"] as const) {
      const p = new Uint8ClampedArray(16 * 16 * 4);
      for (let i = 0; i < p.length; i += 4) {
        p[i] = p[i + 1] = p[i + 2] = 120;
        p[i + 3] = 255;
      }
      applyDistortion(p, 16, 16, { ...base, kind, strength: 0.6 });
      for (let i = 0; i < p.length; i += 4) {
        expect(p[i]).toBe(120);
      }
    }
  });

  it("leaves pixels outside the circle untouched", () => {
    const w = 40;
    const h = 40;
    const p = gradient(w, h);
    const before = [...p];
    applyDistortion(p, w, h, { ...base, radius: 0.2, strength: 0.8, kind: "swirl" });
    const corner = 0;
    expect(p[corner]).toBe(before[corner]);
    expect(p[corner + 1]).toBe(before[corner + 1]);
    expect(p[corner + 2]).toBe(before[corner + 2]);
    expect([...p]).not.toEqual(before);
  });

  it("bulges and pinches in opposite directions", () => {
    const w = 24;
    const h = 24;
    const bulged = gradient(w, h);
    const pinched = gradient(w, h);
    const source = gradient(w, h);
    applyDistortion(bulged, w, h, { ...base, kind: "bulge", strength: 0.6 });
    applyDistortion(pinched, w, h, { ...base, kind: "bulge", strength: -0.6 });
    expect([...bulged]).not.toEqual([...source]);
    expect([...pinched]).not.toEqual([...source]);
    expect([...bulged]).not.toEqual([...pinched]);
  });

  it("changes the ripple pattern with frequency", () => {
    const w = 24;
    const h = 24;
    const slow = gradient(w, h);
    const fast = gradient(w, h);
    applyDistortion(slow, w, h, { ...base, radius: 0.45, kind: "ripple", strength: 0.5, frequency: 2 });
    applyDistortion(fast, w, h, { ...base, radius: 0.45, kind: "ripple", strength: 0.5, frequency: 7 });
    expect([...slow]).not.toEqual([...fast]);
  });
});

describe("crop geometry", () => {
  it("locks a drag to 16:9", () => {
    const s = constrainSelection({ x: 10, y: 10 }, { x: 330, y: 60 }, 16 / 9, 400, 400);
    expect(Math.abs(s.w / s.h - 16 / 9)).toBeLessThan(0.001);
  });

  it("keeps a locked selection inside the canvas", () => {
    const s = constrainSelection({ x: 380, y: 380 }, { x: 0, y: 0 }, 4 / 3, 400, 400);
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.y).toBeGreaterThanOrEqual(0);
    expect(s.x + s.w).toBeLessThanOrEqual(400.001);
    expect(s.y + s.h).toBeLessThanOrEqual(400.001);
    expect(Math.abs(s.w / s.h - 4 / 3)).toBeLessThan(0.001);
  });

  it("returns the free drag rectangle when no ratio is set", () => {
    const s = constrainSelection({ x: 20, y: 30 }, { x: 120, y: 230 }, null, 400, 400);
    expect(s).toEqual({ x: 20, y: 30, w: 100, h: 200 });
  });

  it("centres the largest ratio-sized selection", () => {
    const s = centeredSelection(1, 400, 300);
    expect(s.w).toBe(300);
    expect(s.h).toBe(300);
    expect(s.x).toBe(50);
    expect(s.y).toBe(0);
  });
});

describe("colour wheel", () => {
  it("treats zero strength as neutral", () => {
    expect(isNeutralWheel({ hue: 210, strength: 0 })).toBe(true);
    const p = pixel(200, 40, 10);
    applyWheel(p, { hue: 120, strength: 0 });
    expect([...p]).toEqual([200, 40, 10, 255]);
  });

  it("steers a saturated hue toward the target", () => {
    const p = pixel(255, 0, 0);
    applyWheel(p, { hue: 120, strength: 1 });
    expect(p[1]).toBeGreaterThan(p[0]);
    expect(p[1]).toBeGreaterThan(p[2]);
  });

  it("leaves grey pixels alone because they carry no hue", () => {
    const p = pixel(90, 90, 90);
    applyWheel(p, { hue: 300, strength: 1 });
    expect([...p]).toEqual([90, 90, 90, 255]);
  });

  it("keeps HSL lightness stable so tonal shape survives", () => {
    const before = pixel(220, 60, 30);
    const after = pixel(220, 60, 30);
    const [, , lBefore] = rgbToHsl(before[0] / 255, before[1] / 255, before[2] / 255);
    applyWheel(after, { hue: 200, strength: 0.6 });
    const [, , lAfter] = rgbToHsl(after[0] / 255, after[1] / 255, after[2] / 255);
    expect(Math.abs(lAfter - lBefore)).toBeLessThan(0.03);
  });

  it("measures hue delta along the shortest arc", () => {
    expect(hueDelta(350, 10)).toBe(20);
    expect(hueDelta(10, 350)).toBe(-20);
    expect(hueDelta(0, 180)).toBe(-180);
  });
});

describe("hsl conversion", () => {
  it("maps degree hues to the expected primaries", () => {
    expect(hslToRgb(0, 1, 0.5)).toEqual([1, 0, 0]);
    expect(hslToRgb(120, 1, 0.5)).toEqual([0, 1, 0]);
    expect(hslToRgb(240, 1, 0.5)).toEqual([0, 0, 1]);
  });
});

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}
