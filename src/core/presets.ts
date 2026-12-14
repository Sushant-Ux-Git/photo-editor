import type { FilterRecipe } from "./types";
import type { StorageLike } from "./project";

export interface CustomPreset {
  id: string;
  name: string;
  recipe: FilterRecipe;
  createdAt: string;
}

export const PRESETS_KEY = "photo-editor:presets:v1";
const MAX_PRESETS = 24;

export function loadPresets(storage: StorageLike): CustomPreset[] {
  const raw = storage.getItem(PRESETS_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isPreset).slice(0, MAX_PRESETS);
  } catch {
    return [];
  }
}

export function storePresets(storage: StorageLike, presets: CustomPreset[]): boolean {
  try {
    storage.setItem(PRESETS_KEY, JSON.stringify(presets.slice(0, MAX_PRESETS)));
    return true;
  } catch {
    return false;
  }
}

/** Adds or replaces a preset by name, returning the new list. */
export function upsertPreset(presets: CustomPreset[], preset: CustomPreset): CustomPreset[] {
  const without = presets.filter(
    (item) => item.id !== preset.id && item.name.toLowerCase() !== preset.name.toLowerCase(),
  );
  return [preset, ...without].slice(0, MAX_PRESETS);
}

function isPreset(value: unknown): value is CustomPreset {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.recipe === "object" &&
    record.recipe !== null
  );
}
