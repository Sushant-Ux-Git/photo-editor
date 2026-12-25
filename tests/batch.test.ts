import { describe, expect, it } from "vitest";
import {
  ACTIVE_ENTRY_KEY,
  AUTOSAVE_OWNER_KEY,
  COPIED_PRESET_KEY,
  applyPresetToProject,
  cloneOpsWithFreshIds,
  createCopiedPreset,
  editCount,
  loadActiveEntryLocal,
  loadAutosaveOwner,
  loadCopiedPresetLocal,
  opsFingerprint,
  parseCopiedPreset,
  serializeCopiedPreset,
  snapshotPreset,
  storeActiveEntryLocal,
  storeAutosaveOwner,
  storeCopiedPresetLocal,
  summarizeSelection,
  type CopiedPreset,
} from "../src/core/batch";
import {
  DEFAULT_ADJUSTMENTS,
  defaultCurves,
  defaultHslBands,
  defaultBalance,
  newId,
  type Op,
  type Project,
} from "../src/core/types";

function makeProject(name = "first", ops: Op[] = []): Project {
  const layerId = newId("layer");
  return {
    version: 1,
    name,
    layers: [
      {
        id: layerId,
        name: "Background",
        source: "data:image/png;base64,AAAA",
        visible: true,
        opacity: 1,
        ops,
      },
    ],
    activeLayerId: layerId,
    width: 640,
    height: 420,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function adjustOp(exposure = 0.5): Op {
  return {
    id: newId("op"),
    kind: "adjust",
    params: { ...DEFAULT_ADJUSTMENTS, exposure },
  };
}

function richOps(): Op[] {
  return [
    adjustOp(0.75),
    {
      id: newId("op"),
      kind: "filter",
      preset: "moody",
      intensity: 0.8,
      recipe: { curves: { rgb: [{ x: 0, y: 0.06 }, { x: 1, y: 0.94 }] } },
    },
  ];
}

function makePreset(project: Project): CopiedPreset {
  const preset = createCopiedPreset(project, "photo_source");
  if (!preset) throw new Error("expected a preset");
  return preset;
}

class FakeStorage {
  private data = new Map<string, string>();
  quota = Infinity;
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (value.length > this.quota) throw new Error("QuotaExceededError");
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  keys(): string[] {
    return [...this.data.keys()];
  }
}

describe("preset capture", () => {
  it("counts edits on the active layer only", () => {
    const empty = makeProject();
    expect(editCount(empty)).toBe(0);
    expect(editCount(null)).toBe(0);
    const edited = makeProject("p", [adjustOp(), { id: newId("op"), kind: "enhance", params: { strength: 0.6, shadows: 0.3, highlights: -0.2, vibrance: 0.3 } }]);
    expect(editCount(edited)).toBe(2);
  });

  it("returns null when there is nothing to copy", () => {
    expect(createCopiedPreset(makeProject(), "photo_1")).toBeNull();
  });

  it("captures the active layer's ops without aliasing the project", () => {
    const project = makeProject("first", richOps());
    const preset = createCopiedPreset(project, "photo_1");
    expect(preset).not.toBeNull();
    expect(preset?.version).toBe(1);
    expect(preset?.sourceId).toBe("photo_1");
    expect(preset?.sourceName).toBe("first");
    expect(preset?.ops).toHaveLength(2);
    expect(Number.isNaN(Date.parse(preset?.copiedAt ?? ""))).toBe(false);

    // Mutating the source afterwards must not silently rewrite the snapshot.
    const adjust = project.layers[0].ops[0];
    if (adjust.kind === "adjust") adjust.params.exposure = -1;
    project.layers[0].ops.push(adjustOp(0.1));
    expect(preset?.ops).toHaveLength(2);
    const saved = preset?.ops[0];
    expect(saved?.kind === "adjust" ? saved.params.exposure : null).toBe(0.75);
  });

  it("snapshotPreset follows an empty edit stack (reset) too", () => {
    const project = makeProject("first", []);
    const preset = snapshotPreset(project, "photo_1", "2026-02-02T00:00:00.000Z");
    expect(preset.ops).toEqual([]);
    expect(preset.copiedAt).toBe("2026-02-02T00:00:00.000Z");
  });
});

describe("preset application", () => {
  it("replaces only the target's active-layer ops and keeps its identity", () => {
    const source = makeProject("source", richOps());
    const target = makeProject("target", [adjustOp(-0.5)]);
    target.width = 1200;
    target.height = 800;
    target.layers[0].source = "data:image/png;base64,BBBB";
    target.layers[0].name = "Target layer";
    const secondLayer = {
      id: newId("layer"),
      name: "Second",
      source: "data:image/png;base64,CCCC",
      visible: true,
      opacity: 0.5,
      ops: [adjustOp(0.2)],
    };
    target.layers.push(secondLayer);
    target.activeLayerId = target.layers[0].id;

    const preset = makePreset(source);
    const presetIds = preset.ops.map((op) => op.id);
    const targetOldIds = target.layers[0].ops.map((op) => op.id);

    const next = applyPresetToProject(target, preset);
    expect(next).not.toBe(target);
    expect(target.layers[0].ops[0]).toBeDefined();
    expect(target.layers[0].ops).toHaveLength(1); // original untouched
    expect(next.name).toBe("target");
    expect(next.width).toBe(1200);
    expect(next.height).toBe(800);
    expect(next.layers[0].source).toBe("data:image/png;base64,BBBB");
    expect(next.layers[0].name).toBe("Target layer");
    expect(next.layers[1].ops).toHaveLength(1);
    expect(next.layers[1].ops[0].id).toBe(secondLayer.ops[0].id);
    expect(next.layers[0].ops).toHaveLength(2);
    expect(next.layers[0].ops.map((op) => op.kind)).toEqual(["adjust", "filter"]);
    expect(next.layers[0].ops[0].kind === "adjust" && next.layers[0].ops[0].params.exposure).toBe(0.75);
    const nextIds = next.layers[0].ops.map((op) => op.id);
    expect(new Set(nextIds).size).toBe(2);
    for (const id of nextIds) {
      expect(presetIds).not.toContain(id);
      expect(targetOldIds).not.toContain(id);
    }
    expect(preset.ops.map((op) => op.id)).toEqual(presetIds);
    expect(Date.parse(next.updatedAt)).toBeGreaterThan(Date.parse("2026-01-01T00:00:00.000Z"));
  });

  it("keeps masks and portable geometry attached to the cloned ops", () => {
    const source = makeProject("source", [
      adjustOp(0.4),
      { id: newId("op"), kind: "crop", rect: { x: 0.1, y: 0.2, w: 0.7, h: 0.6 } },
      { id: newId("op"), kind: "rotate", quarterTurns: 1 },
    ]);
    const firstOp = source.layers[0].ops[0];
    if (firstOp.kind === "adjust") {
      firstOp.mask = { kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, invert: false };
    }
    const preset = makePreset(source);
    const next = applyPresetToProject(makeProject("target"), preset);
    expect(next.layers[0].ops.map((op) => op.kind)).toEqual(["adjust", "crop", "rotate"]);
    const adjust = next.layers[0].ops[0];
    expect(adjust.kind === "adjust" ? adjust.mask?.kind : null).toBe("linear");
    expect(next.layers[0].ops[1].kind === "crop" && next.layers[0].ops[1].rect.w).toBe(0.7);
  });

  it("handles every supported op kind without sharing references", () => {
    const allOps: Op[] = [
      { id: newId("op"), kind: "adjust", params: { ...DEFAULT_ADJUSTMENTS, saturation: 0.2 } },
      { id: newId("op"), kind: "curves", channels: defaultCurves() },
      { id: newId("op"), kind: "hsl", bands: defaultHslBands() },
      { id: newId("op"), kind: "balance", params: defaultBalance() },
      { id: newId("op"), kind: "wheel", params: { hue: 120, strength: 0.3 } },
      {
        id: newId("op"),
        kind: "lut",
        name: "demo",
        size: 2,
        dimensionality: 3,
        data: "AAAA",
        strength: 0.5,
      },
      { id: newId("op"), kind: "rotate", quarterTurns: 2 },
      { id: newId("op"), kind: "flip", axis: "horizontal" },
      { id: newId("op"), kind: "wobble", params: { amplitude: 0.05, frequency: 3 } },
      {
        id: newId("op"),
        kind: "distortion",
        params: { kind: "swirl", cx: 0.5, cy: 0.5, radius: 0.3, strength: 0.4, frequency: 4, falloff: 0.5 },
      },
      { id: newId("op"), kind: "enhance", params: { strength: 0.5, shadows: 0.3, highlights: -0.2, vibrance: 0.2 } },
      { id: newId("op"), kind: "filter", preset: "vivid", intensity: 0.9 },
      { id: newId("op"), kind: "crop", rect: { x: 0, y: 0, w: 1, h: 1 } },
    ];
    const preset = makePreset(makeProject("source", allOps));
    const cloned = cloneOpsWithFreshIds(preset.ops);
    expect(cloned.map((op) => op.kind)).toEqual(allOps.map((op) => op.kind));
    expect(new Set(cloned.map((op) => op.id)).size).toBe(allOps.length);
    expect(opsFingerprint(cloned)).toBe(opsFingerprint(allOps));
    const next = applyPresetToProject(makeProject("target"), preset);
    if (next.layers[0].ops[0].kind === "adjust") next.layers[0].ops[0].params.exposure = 2;
    const original = preset.ops[0];
    expect(original.kind === "adjust" ? original.params.exposure : null).toBe(0);
  });
});

describe("preset fingerprint and validation", () => {
  it("ignores op ids but notices setting changes", () => {
    const a = adjustOp(0.5);
    const b = { ...adjustOp(0.5), id: "other_id" };
    expect(opsFingerprint([a])).toBe(opsFingerprint([b]));
    expect(opsFingerprint([a])).not.toBe(opsFingerprint([adjustOp(0.6)]));
  });

  it("round-trips a serialized preset", () => {
    const preset = makePreset(makeProject("first", richOps()));
    const parsed = parseCopiedPreset(serializeCopiedPreset(preset));
    expect(parsed).toEqual(preset);
  });

  it("rejects broken or unknown payloads", () => {
    expect(parseCopiedPreset(null)).toBeNull();
    expect(parseCopiedPreset("")).toBeNull();
    expect(parseCopiedPreset("{not json")).toBeNull();
    expect(parseCopiedPreset("[]")).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ version: 2, ops: [], sourceName: "x", sourceId: null, copiedAt: "" }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ version: 1, ops: "nope", sourceName: "x", sourceId: null, copiedAt: "" }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ version: 1, ops: [], sourceName: 7, sourceId: null, copiedAt: "" }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ version: 1, ops: [], sourceName: "x", sourceId: 4, copiedAt: "" }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ version: 1, ops: [], sourceName: "x", sourceId: null, copiedAt: 1 }))).toBeNull();
    const base = { version: 1, sourceName: "x", sourceId: null, copiedAt: "2026-01-01T00:00:00.000Z" };
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [{ id: "op_1", kind: "unknown" }] }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [{ id: "", kind: "adjust", params: {} }] }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [{ id: "op_1", kind: "adjust" }] }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [{ id: "op_1", kind: "rotate", quarterTurns: 4 }] }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [{ id: "op_1", kind: "filter", preset: "vivid", intensity: "1" }] }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [{ id: "op_1", kind: "crop", rect: null }] }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [{ id: "op_1", kind: "adjust", params: {}, mask: 5 }] }))).toBeNull();
    expect(parseCopiedPreset(JSON.stringify({ ...base, ops: [] }))).toEqual({ ...base, ops: [] });
  });
});

describe("browser cache helpers", () => {
  it("mirrors the preset to localStorage and restores it", () => {
    const storage = new FakeStorage();
    const preset = makePreset(makeProject("first", richOps()));
    expect(storeCopiedPresetLocal(storage, preset)).toBe(true);
    expect(storage.getItem(COPIED_PRESET_KEY)).toBeTruthy();
    expect(loadCopiedPresetLocal(storage)).toEqual(preset);
  });

  it("falls back cleanly when a preset is too large for localStorage", () => {
    const storage = new FakeStorage();
    const preset = makePreset(makeProject("first", richOps()));
    expect(storeCopiedPresetLocal(storage, preset)).toBe(true);
    storage.quota = 20;
    const bigger = snapshotPreset(makeProject("first", richOps()), "photo_2");
    expect(storeCopiedPresetLocal(storage, bigger)).toBe(false);
    expect(storage.getItem(COPIED_PRESET_KEY)).toBeNull();
    expect(loadCopiedPresetLocal(storage)).toBeNull();
  });

  it("removes corrupt cached payloads instead of returning them", () => {
    const storage = new FakeStorage();
    storage.setItem(COPIED_PRESET_KEY, '{"version":1,"ops":[{"id":"x","kind":"bad"}]}');
    expect(loadCopiedPresetLocal(storage)).toBeNull();
    expect(storage.getItem(COPIED_PRESET_KEY)).toBeNull();
  });

  it("stores active entry and autosave owner ids", () => {
    const storage = new FakeStorage();
    storeActiveEntryLocal(storage, "photo_7");
    expect(storage.getItem(ACTIVE_ENTRY_KEY)).toBe("photo_7");
    expect(loadActiveEntryLocal(storage)).toBe("photo_7");
    storeActiveEntryLocal(storage, null);
    expect(loadActiveEntryLocal(storage)).toBeNull();

    storeAutosaveOwner(storage, "photo_7");
    expect(storage.getItem(AUTOSAVE_OWNER_KEY)).toBe("photo_7");
    expect(loadAutosaveOwner(storage)).toBe("photo_7");
    storeAutosaveOwner(storage, null);
    expect(loadAutosaveOwner(storage)).toBeNull();
  });
});

describe("selection summary", () => {
  it("reports none, some and all states", () => {
    expect(summarizeSelection([])).toEqual({ selected: 0, total: 0, all: false, some: false });
    expect(summarizeSelection([{ selected: false }, { selected: false }])).toEqual({
      selected: 0,
      total: 2,
      all: false,
      some: false,
    });
    expect(summarizeSelection([{ selected: true }, { selected: false }, { selected: false }])).toEqual({
      selected: 1,
      total: 3,
      all: false,
      some: true,
    });
    expect(summarizeSelection([{ selected: true }, { selected: true }])).toEqual({
      selected: 2,
      total: 2,
      all: true,
      some: false,
    });
  });
});
