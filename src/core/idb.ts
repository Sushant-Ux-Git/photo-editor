import { parseProject, serializeProject } from "./project";
import type { Project } from "./types";

export const DB_NAME = "photo-editor";
export const PROJECT_STORE = "projects";
export const MODEL_STORE = "models";
export const LIBRARY_STORE = "library";
export const PRESET_STORE = "copiedPreset";

const DB_VERSION = 2;
const PROJECT_KEY = "current";
const PRESET_KEY = "current";

interface ProjectRecord {
  key: string;
  json: string;
  updatedAt: number;
}

interface LibraryRecord {
  id: string;
  json: string;
  selected: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface StoredLibraryEntry {
  id: string;
  project: Project;
  selected: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
}

interface PresetRecord {
  key: string;
  json: string;
  updatedAt: number;
}

export interface StoredModel {
  id: string;
  name: string;
  type: string;
  size: number;
  addedAt: number;
  blob: Blob;
  meta?: unknown;
}

export interface ModelSummary {
  id: string;
  name: string;
  type: string;
  size: number;
  addedAt: number;
}

export interface ModelInput {
  id?: string;
  name: string;
  type?: string;
  blob: Blob;
  meta?: unknown;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let writeChain: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = writeChain.then(task, task);
  writeChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECT_STORE)) {
        db.createObjectStore(PROJECT_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(MODEL_STORE)) {
        db.createObjectStore(MODEL_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(LIBRARY_STORE)) {
        db.createObjectStore(LIBRARY_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(PRESET_STORE)) {
        db.createObjectStore(PRESET_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });

  return dbPromise;
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function requestResult<T>(request: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

/** Saves the current edit graph as JSON, which keeps project validation intact. */
export function saveStoredProject(project: Project): Promise<boolean> {
  return enqueue(async () => {
    const db = await openDb();
    if (!db) return false;
    try {
      const tx = db.transaction(PROJECT_STORE, "readwrite");
      const record: ProjectRecord = {
        key: PROJECT_KEY,
        json: serializeProject(project),
        updatedAt: Date.now(),
      };
      tx.objectStore(PROJECT_STORE).put(record);
      await transactionDone(tx);
      return true;
    } catch {
      return false;
    }
  });
}

export async function loadStoredProject(): Promise<Project | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction(PROJECT_STORE, "readonly");
    const record = await requestResult<ProjectRecord | undefined>(
      tx.objectStore(PROJECT_STORE).get(PROJECT_KEY),
    );
    if (!record || typeof record.json !== "string") return null;
    return parseProject(record.json);
  } catch {
    return null;
  }
}

export function clearStoredProject(): Promise<boolean> {
  return enqueue(async () => {
    const db = await openDb();
    if (!db) return false;
    try {
      const tx = db.transaction(PROJECT_STORE, "readwrite");
      tx.objectStore(PROJECT_STORE).delete(PROJECT_KEY);
      await transactionDone(tx);
      return true;
    } catch {
      return false;
    }
  });
}

/* --- multi-photo workspace (Photos tray / batch paste) --- */

export function saveLibraryEntry(entry: StoredLibraryEntry): Promise<boolean> {
  return enqueue(async () => {
    const db = await openDb();
    if (!db) return false;
    try {
      const tx = db.transaction(LIBRARY_STORE, "readwrite");
      const record: LibraryRecord = {
        id: entry.id,
        json: JSON.stringify(entry.project),
        selected: entry.selected,
        order: entry.order,
        createdAt: entry.createdAt,
        updatedAt: Date.now(),
      };
      tx.objectStore(LIBRARY_STORE).put(record);
      await transactionDone(tx);
      return true;
    } catch {
      return false;
    }
  });
}

export async function loadLibraryEntries(): Promise<StoredLibraryEntry[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction(LIBRARY_STORE, "readonly");
    const records = await requestResult<LibraryRecord[]>(
      tx.objectStore(LIBRARY_STORE).getAll(),
    );
    const entries: StoredLibraryEntry[] = [];
    for (const record of records) {
      if (!record || typeof record.id !== "string" || typeof record.json !== "string") continue;
      try {
        entries.push({
          id: record.id,
          project: parseProject(record.json),
          selected: record.selected === true,
          order: typeof record.order === "number" ? record.order : 0,
          createdAt: typeof record.createdAt === "number" ? record.createdAt : 0,
          updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
        });
      } catch {
        // Skip a corrupt entry instead of breaking the whole workspace.
      }
    }
    entries.sort(
      (a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
    return entries;
  } catch {
    return [];
  }
}

export function deleteLibraryEntry(id: string): Promise<boolean> {
  return enqueue(async () => {
    const db = await openDb();
    if (!db) return false;
    try {
      const tx = db.transaction(LIBRARY_STORE, "readwrite");
      tx.objectStore(LIBRARY_STORE).delete(id);
      await transactionDone(tx);
      return true;
    } catch {
      return false;
    }
  });
}

/* --- copied preset cache (offline clipboard for Copy/Paste Preset) --- */

export function saveCopiedPresetJson(json: string): Promise<boolean> {
  return enqueue(async () => {
    const db = await openDb();
    if (!db) return false;
    try {
      const tx = db.transaction(PRESET_STORE, "readwrite");
      const record: PresetRecord = { key: PRESET_KEY, json, updatedAt: Date.now() };
      tx.objectStore(PRESET_STORE).put(record);
      await transactionDone(tx);
      return true;
    } catch {
      return false;
    }
  });
}

export async function loadCopiedPresetJson(): Promise<string | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction(PRESET_STORE, "readonly");
    const record = await requestResult<PresetRecord | undefined>(
      tx.objectStore(PRESET_STORE).get(PRESET_KEY),
    );
    return record && typeof record.json === "string" ? record.json : null;
  } catch {
    return null;
  }
}

/* --- model cache (for licensed ONNX models added later) --- */

export function saveModel(input: ModelInput): Promise<StoredModel | null> {
  return enqueue(async () => {
    const db = await openDb();
    if (!db) return null;
    try {
      const id =
        input.id ?? `model_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const record: StoredModel = {
        id,
        name: input.name,
        type: input.type || input.blob.type || "application/octet-stream",
        size: input.blob.size,
        addedAt: Date.now(),
        blob: input.blob,
        meta: input.meta,
      };
      const tx = db.transaction(MODEL_STORE, "readwrite");
      tx.objectStore(MODEL_STORE).put(record);
      await transactionDone(tx);
      return record;
    } catch {
      return null;
    }
  });
}

export async function getModel(id: string): Promise<StoredModel | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction(MODEL_STORE, "readonly");
    const record = await requestResult<StoredModel | undefined>(
      tx.objectStore(MODEL_STORE).get(id),
    );
    return record ?? null;
  } catch {
    return null;
  }
}

export async function listModels(): Promise<ModelSummary[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction(MODEL_STORE, "readonly");
    const records = await requestResult<StoredModel[]>(tx.objectStore(MODEL_STORE).getAll());
    return records.map(({ id, name, type, size, addedAt }) => ({
      id,
      name,
      type,
      size,
      addedAt,
    }));
  } catch {
    return [];
  }
}

export function deleteModel(id: string): Promise<boolean> {
  return enqueue(async () => {
    const db = await openDb();
    if (!db) return false;
    try {
      const tx = db.transaction(MODEL_STORE, "readwrite");
      tx.objectStore(MODEL_STORE).delete(id);
      await transactionDone(tx);
      return true;
    } catch {
      return false;
    }
  });
}
