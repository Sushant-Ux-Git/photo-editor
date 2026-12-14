import { describe, expect, it } from "vitest";
import {
  CLEAN_DOWNLOAD_KEY,
  cleanFileName,
  loadCleanOnDownload,
  mimeFromDataUrl,
  originalFileName,
  outputExtension,
  safeBaseName,
  saveCleanOnDownload,
  type PreferenceStore,
} from "../src/core/privacy";

function memoryStore(initial?: Record<string, string>): PreferenceStore & {
  values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial ?? {}));
  return {
    values,
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

describe("clean-download preference", () => {
  it("defaults to cleaning when nothing is stored", () => {
    expect(loadCleanOnDownload(memoryStore())).toBe(true);
  });

  it("persists both choices", () => {
    const store = memoryStore();
    expect(saveCleanOnDownload(store, false)).toBe(true);
    expect(store.values.get(CLEAN_DOWNLOAD_KEY)).toBe("0");
    expect(loadCleanOnDownload(store)).toBe(false);

    expect(saveCleanOnDownload(store, true)).toBe(true);
    expect(loadCleanOnDownload(store)).toBe(true);
  });

  it("treats explicit off values as off and unknown values as on", () => {
    expect(loadCleanOnDownload(memoryStore({ [CLEAN_DOWNLOAD_KEY]: "false" }))).toBe(false);
    expect(loadCleanOnDownload(memoryStore({ [CLEAN_DOWNLOAD_KEY]: "off" }))).toBe(false);
    expect(loadCleanOnDownload(memoryStore({ [CLEAN_DOWNLOAD_KEY]: "maybe" }))).toBe(true);
  });

  it("reports a storage failure instead of throwing", () => {
    const store: PreferenceStore = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    expect(loadCleanOnDownload(store)).toBe(true);
    expect(saveCleanOnDownload(store, false)).toBe(false);
  });
});

describe("download names", () => {
  it("keeps names safe and removes only a short extension", () => {
    expect(safeBaseName("holiday.photo.jpg")).toBe("holiday.photo");
    expect(safeBaseName("a/b:c*?.png")).toBe("a-b-c");
    expect(safeBaseName("  .  ")).toBe("photo");
    expect(safeBaseName("x".repeat(120)).length).toBe(80);
  });

  it("uses the chosen encoder extension", () => {
    expect(outputExtension("image/jpeg")).toBe("jpg");
    expect(outputExtension("image/png")).toBe("png");
    expect(cleanFileName("Trip 2026.jpg", "image/jpeg")).toBe("Trip 2026-clean.jpg");
    expect(cleanFileName("receipt.png", "image/png")).toBe("receipt-clean.png");
  });

  it("keeps a sensible original extension", () => {
    expect(originalFileName("photo.jpg", "image/png")).toBe("photo.png");
    expect(originalFileName("photo.jpg", "image/webp")).toBe("photo.webp");
    expect(originalFileName("photo.jpg", "image/jpeg")).toBe("photo.jpg");
    expect(originalFileName("photo", "")).toBe("photo.jpg");
  });

  it("reads the MIME type from a data URL", () => {
    expect(mimeFromDataUrl("data:image/png;base64,AAAA")).toBe("image/png");
    expect(mimeFromDataUrl("data:image/jpeg;base64,AAAA")).toBe("image/jpeg");
    expect(mimeFromDataUrl("blob:http://localhost/1234")).toBe("");
  });
});
