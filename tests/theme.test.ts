import { describe, expect, it } from "vitest";
import { THEME_KEY, loadTheme, resolveTheme, saveTheme } from "../src/ui/theme";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

describe("resolveTheme", () => {
  it("follows the OS preference in system mode", () => {
    expect(resolveTheme("system", true)).toBe("light");
    expect(resolveTheme("system", false)).toBe("dark");
  });

  it("honours an explicit light choice over a dark OS", () => {
    expect(resolveTheme("light", false)).toBe("light");
  });

  it("honours an explicit dark choice over a light OS", () => {
    expect(resolveTheme("dark", true)).toBe("dark");
  });
});

describe("theme persistence", () => {
  it("defaults to system when nothing is stored", () => {
    expect(loadTheme(memoryStorage())).toBe("system");
  });

  it("ignores unknown stored values", () => {
    expect(loadTheme(memoryStorage({ [THEME_KEY]: "sepia" }))).toBe("system");
  });

  it("round-trips every choice", () => {
    const storage = memoryStorage();
    for (const choice of ["light", "dark", "system"] as const) {
      saveTheme(storage, choice);
      expect(loadTheme(storage)).toBe(choice);
    }
  });

  it("survives a storage that refuses writes", () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Storage;
    expect(() => saveTheme(storage, "light")).not.toThrow();
  });
});
