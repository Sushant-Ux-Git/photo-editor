/* Shared privacy preference and download-name helpers.
 *
 * The editor's exports are re-encoded through a canvas, so they never carry
 * source EXIF. The cleaner additionally uses this stored preference to decide
 * whether an untouched original may be downloaded from that tool. The default
 * is on: the safest behaviour is also the one that needs no decision.
 */

export const CLEAN_DOWNLOAD_KEY = "photo-editor:clean-on-download";

export interface PreferenceStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStore(): PreferenceStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** True unless the person explicitly turned the preference off. */
export function loadCleanOnDownload(store?: PreferenceStore | null): boolean {
  const target = store === undefined ? defaultStore() : store;
  if (!target) return true;
  try {
    const raw = target.getItem(CLEAN_DOWNLOAD_KEY);
    if (raw === "0" || raw === "false" || raw === "off") return false;
  } catch {
    // A blocked storage area must not make the app less private.
  }
  return true;
}

/** Returns false when the browser refuses to persist the choice. */
export function saveCleanOnDownload(
  store: PreferenceStore | null | undefined,
  value: boolean,
): boolean {
  const target = store === undefined ? defaultStore() : store;
  if (!target) return false;
  try {
    target.setItem(CLEAN_DOWNLOAD_KEY, value ? "1" : "0");
    return true;
  } catch {
    return false;
  }
}

/** Keeps generated names safe on Windows, macOS and Android. */
export function safeBaseName(name: string, fallback = "photo"): string {
  const withoutExtension = name.replace(/\.[a-z0-9]{1,8}$/i, "");
  const cleaned = withoutExtension
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .trim()
    .replace(/^[.\s-]+|[.\s-]+$/g, "");
  return (cleaned || fallback).slice(0, 80);
}

/** File extension used by the cleaner for its two canvas encoders. */
export function outputExtension(mime: string): "jpg" | "png" {
  return mime === "image/png" ? "png" : "jpg";
}

export function cleanFileName(name: string, mime: string): string {
  return `${safeBaseName(name)}-clean.${outputExtension(mime)}`;
}

export function originalFileName(name: string, mime: string): string {
  const type = mime.toLowerCase();
  const extension = type === "image/png"
    ? "png"
    : type === "image/webp"
      ? "webp"
      : type === "image/gif"
        ? "gif"
        : type === "image/avif"
          ? "avif"
          : "jpg";
  return `${safeBaseName(name)}.${extension}`;
}

/** MIME type embedded in a data: URL, or an empty string. */
export function mimeFromDataUrl(url: string): string {
  const match = /^data:([^;,]+)[;,]/.exec(url);
  return match ? match[1].toLowerCase() : "";
}
