import type { StorageLike } from "./project";
import { newId, type Layer, type Op, type Project } from "./types";

/**
 * Copy Preset / Paste Preset works on the active layer's edit graph. The preset
 * is a plain list of ops, so it carries no pixels and can be applied to any
 * photo with that photo's own source bitmap and dimensions left untouched.
 */
export const COPIED_PRESET_KEY = "photo-editor:copied-preset:v1";
export const ACTIVE_ENTRY_KEY = "photo-editor:active-entry:v1";
export const AUTOSAVE_OWNER_KEY = "photo-editor:autosave-owner:v1";

/** Keeps memory and IndexedDB use bounded on low-end devices. */
export const MAX_LIBRARY = 24;

export interface CopiedPreset {
  version: 1;
  ops: Op[];
  /** Library id of the photo the preset came from, for live updates. */
  sourceId: string | null;
  sourceName: string;
  copiedAt: string;
}

export interface SelectionSummary {
  selected: number;
  total: number;
  all: boolean;
  some: boolean;
}

const OP_KINDS = new Set<string>([
  "adjust",
  "curves",
  "hsl",
  "balance",
  "wheel",
  "lut",
  "rotate",
  "flip",
  "wobble",
  "distortion",
  "enhance",
  "filter",
  "crop",
]);

export function activeLayerOf(project: Project): Layer | null {
  return (
    project.layers.find((layer) => layer.id === project.activeLayerId) ??
    project.layers[0] ??
    null
  );
}

/** Number of edits on the layer that Copy Preset / status lines refer to. */
export function editCount(project: Project | null): number {
  if (!project) return 0;
  return activeLayerOf(project)?.ops.length ?? 0;
}

/** Captures the active layer's edits. Returns null when there is nothing to copy. */
export function createCopiedPreset(
  project: Project,
  sourceId: string | null,
): CopiedPreset | null {
  const layer = activeLayerOf(project);
  if (!layer || layer.ops.length === 0) return null;
  return snapshotPreset(project, sourceId);
}

/**
 * Captures the active layer's ops into a preset. Unlike createCopiedPreset it
 * also accepts an empty edit stack, for callers that explicitly want to store
 * or replace a preset snapshot.
 */
export function snapshotPreset(
  project: Project,
  sourceId: string | null,
  copiedAt = new Date().toISOString(),
): CopiedPreset {
  const layer = activeLayerOf(project);
  return {
    version: 1,
    ops: layer ? structuredClone(layer.ops) : [],
    sourceId,
    sourceName: project.name || "Untitled",
    copiedAt,
  };
}

/**
 * Fingerprint of the edit graph with op ids removed. Live sync uses this so
 * re-applying the preset to its own source (which only rotates ids) does not
 * trigger another cache write.
 */
export function opsFingerprint(ops: readonly Op[]): string {
  return JSON.stringify(ops, (key, value) => (key === "id" ? undefined : value));
}

/**
 * Applies a copied preset to a target photo. The target keeps its own name,
 * dimensions, layers and source bitmap; only the active layer's edit stack is
 * replaced, with fresh op ids so references in the target stay independent.
 */
export function applyPresetToProject(target: Project, preset: CopiedPreset): Project {
  const next = structuredClone(target);
  const layer = activeLayerOf(next);
  if (!layer) return next;
  layer.ops = cloneOpsWithFreshIds(preset.ops);
  next.updatedAt = new Date().toISOString();
  return next;
}

export function cloneOpsWithFreshIds(ops: readonly Op[]): Op[] {
  return structuredClone(ops as Op[]).map((op) => {
    op.id = newId("op");
    return op;
  });
}

export function serializeCopiedPreset(preset: CopiedPreset): string {
  return JSON.stringify(preset);
}

/** Validates a cached preset read from localStorage or IndexedDB. */
export function parseCopiedPreset(raw: string | null | undefined): CopiedPreset | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.version !== 1) return null;
  if (!Array.isArray(parsed.ops)) return null;
  if (typeof parsed.sourceName !== "string") return null;
  if (parsed.sourceId !== null && typeof parsed.sourceId !== "string") return null;
  if (typeof parsed.copiedAt !== "string") return null;

  const ops: Op[] = [];
  for (const item of parsed.ops) {
    const op = validateOp(item);
    if (!op) return null;
    ops.push(op);
  }
  return {
    version: 1,
    ops,
    sourceId: parsed.sourceId ?? null,
    sourceName: parsed.sourceName,
    copiedAt: parsed.copiedAt,
  };
}

function validateOp(value: unknown): Op | null {
  if (!isRecord(value)) return null;
  if (typeof value.kind !== "string" || !OP_KINDS.has(value.kind)) return null;
  if (typeof value.id !== "string" || value.id.length === 0) return null;
  if (value.mask !== undefined && !isRecord(value.mask)) return null;

  switch (value.kind) {
    case "adjust":
    case "balance":
    case "wheel":
    case "wobble":
    case "distortion":
    case "enhance":
      if (!isRecord(value.params)) return null;
      break;
    case "curves":
      if (!isRecord(value.channels)) return null;
      break;
    case "hsl":
      if (!isRecord(value.bands)) return null;
      break;
    case "lut":
      if (
        typeof value.data !== "string" ||
        typeof value.size !== "number" ||
        typeof value.strength !== "number" ||
        (value.dimensionality !== 1 && value.dimensionality !== 3)
      ) {
        return null;
      }
      break;
    case "rotate":
      if (value.quarterTurns !== 1 && value.quarterTurns !== 2 && value.quarterTurns !== 3) {
        return null;
      }
      break;
    case "flip":
      if (value.axis !== "horizontal" && value.axis !== "vertical") return null;
      break;
    case "filter":
      if (typeof value.preset !== "string" || typeof value.intensity !== "number") return null;
      if (value.recipe !== undefined && !isRecord(value.recipe)) return null;
      break;
    case "crop":
      if (!isRecord(value.rect)) return null;
      break;
  }
  return structuredClone(value) as unknown as Op;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function summarizeSelection(items: ReadonlyArray<{ selected: boolean }>): SelectionSummary {
  const total = items.length;
  const selected = items.reduce((count, item) => count + (item.selected ? 1 : 0), 0);
  return {
    selected,
    total,
    all: total > 0 && selected === total,
    some: selected > 0 && selected < total,
  };
}

/* --- browser cache helpers (offline-safe; no network) --- */

/**
 * Mirrors the copied preset into localStorage. Returns false when the preset is
 * too large (for example a big LUT); IndexedDB still holds it in that case.
 */
export function storeCopiedPresetLocal(storage: StorageLike, preset: CopiedPreset): boolean {
  try {
    storage.setItem(COPIED_PRESET_KEY, serializeCopiedPreset(preset));
    return true;
  } catch {
    try {
      storage.removeItem(COPIED_PRESET_KEY);
    } catch {
      // storage unavailable: nothing to clean up
    }
    return false;
  }
}

export function loadCopiedPresetLocal(storage: StorageLike): CopiedPreset | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(COPIED_PRESET_KEY);
  } catch {
    return null;
  }
  const preset = parseCopiedPreset(raw);
  if (raw !== null && !preset) {
    try {
      storage.removeItem(COPIED_PRESET_KEY);
    } catch {
      // ignore stale cache cleanup failures
    }
  }
  return preset;
}

export function storeActiveEntryLocal(storage: StorageLike, id: string | null): void {
  try {
    if (id) storage.setItem(ACTIVE_ENTRY_KEY, id);
    else storage.removeItem(ACTIVE_ENTRY_KEY);
  } catch {
    // storage blocked: the IndexedDB workspace still restores
  }
}

export function loadActiveEntryLocal(storage: StorageLike): string | null {
  try {
    return storage.getItem(ACTIVE_ENTRY_KEY);
  } catch {
    return null;
  }
}

export function storeAutosaveOwner(storage: StorageLike, id: string | null): void {
  try {
    if (id) storage.setItem(AUTOSAVE_OWNER_KEY, id);
    else storage.removeItem(AUTOSAVE_OWNER_KEY);
  } catch {
    // storage blocked: best effort only
  }
}

export function loadAutosaveOwner(storage: StorageLike): string | null {
  try {
    return storage.getItem(AUTOSAVE_OWNER_KEY);
  } catch {
    return null;
  }
}
