import { parseProject, serializeProject } from "./project";
import type { Project } from "./types";

export const DB_NAME = "photo-editor";
export const PROJECT_STORE = "projects";
export const MODEL_STORE = "models";

const DB_VERSION = 1;
const PROJECT_KEY = "current";

interface ProjectRecord {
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
