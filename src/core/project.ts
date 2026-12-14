import { newId, type Layer, type Project } from "./types";

export const AUTOSAVE_KEY = "photo-editor:project:v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function createLayer(source: string, name = "Background"): Layer {
  return {
    id: newId("layer"),
    name,
    source,
    visible: true,
    opacity: 1,
    ops: [],
  };
}

export function createProject(
  source: string,
  width: number,
  height: number,
  name = "Untitled",
): Project {
  const layer = createLayer(source);
  return {
    version: 1,
    name,
    layers: [layer],
    activeLayerId: layer.id,
    width,
    height,
    updatedAt: new Date().toISOString(),
  };
}

export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

export function parseProject(text: string): Project {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Not valid JSON");
  }
  if (!isRecord(raw)) throw new Error("Project must be an object");
  if (raw.version !== 1) throw new Error(`Unsupported project version: ${String(raw.version)}`);
  if (typeof raw.name !== "string") throw new Error("Project name missing");
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) {
    throw new Error("Project has no layers");
  }
  const layers = raw.layers.map(validateLayer);
  const active = typeof raw.activeLayerId === "string" ? raw.activeLayerId : layers[0].id;
  return {
    version: 1,
    name: raw.name,
    layers,
    activeLayerId: layers.some((l) => l.id === active) ? active : layers[0].id,
    width: typeof raw.width === "number" ? raw.width : 0,
    height: typeof raw.height === "number" ? raw.height : 0,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

function validateLayer(raw: unknown): Layer {
  if (!isRecord(raw)) throw new Error("Layer must be an object");
  if (typeof raw.id !== "string" || typeof raw.source !== "string") {
    throw new Error("Layer id/source missing");
  }
  if (!raw.source.startsWith("data:image/")) {
    throw new Error("Layer source must be a data: image URL");
  }
  if (!Array.isArray(raw.ops)) throw new Error("Layer ops missing");
  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name : "Layer",
    source: raw.source,
    visible: raw.visible !== false,
    opacity: typeof raw.opacity === "number" ? raw.opacity : 1,
    ops: raw.ops as Layer["ops"],
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

export function autosave(project: Project, storage: StorageLike): boolean {
  try {
    storage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
    return true;
  } catch {
    return false;
  }
}

export function loadAutosave(storage: StorageLike): Project | null {
  const raw = storage.getItem(AUTOSAVE_KEY);
  if (!raw) return null;
  try {
    return parseProject(raw);
  } catch {
    return null;
  }
}

/** Drops the saved autosave so a removed image cannot come back on reload. */
export function clearAutosave(storage: StorageLike): void {
  try {
    storage.removeItem(AUTOSAVE_KEY);
  } catch {
    // storage unavailable/blocked: nothing to clear
  }
}
