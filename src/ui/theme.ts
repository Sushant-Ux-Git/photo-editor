export type ThemeChoice = "system" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";

export const THEME_KEY = "photo-editor:theme";

const query = () => window.matchMedia("(prefers-color-scheme: light)");

/** `system` follows the OS; explicit choices win regardless of the OS. */
export function resolveTheme(choice: ThemeChoice, prefersLight: boolean): ResolvedTheme {
  if (choice === "light" || choice === "dark") return choice;
  return prefersLight ? "light" : "dark";
}

export function loadTheme(storage: Storage): ThemeChoice {
  const raw = storage.getItem(THEME_KEY);
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

export function saveTheme(storage: Storage, choice: ThemeChoice): void {
  try {
    storage.setItem(THEME_KEY, choice);
  } catch {
    // storage may be unavailable; the choice still applies for this session
  }
}

/** Resolves the choice against the OS preference and writes data-theme. */
export function applyTheme(choice: ThemeChoice): ResolvedTheme {
  const resolved = resolveTheme(choice, query().matches);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  return resolved;
}

/** Keeps `system` in sync when the OS switches mode while the app is open. */
export function watchSystemTheme(
  getChoice: () => ThemeChoice,
  onSystemChange?: (resolved: ResolvedTheme) => void,
): () => void {
  const media = query();
  const listener = () => {
    if (getChoice() === "system") {
      const resolved = applyTheme("system");
      onSystemChange?.(resolved);
    }
  };
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
