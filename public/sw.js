/* Original offline shell for the photo editor.
 *
 * Strategy:
 *  - production: cache-first, with runtime caching of every same-origin asset
 *  - development: network-first for Vite modules so edits are never stale,
 *    falling back to the cached copy when the network is unavailable
 *  - navigations fall back to the cached index.html
 *  - .wasm/.onnx responses are cached like any other asset, so licensed
 *    models fetched over HTTP stay available offline
 *
 * The page posts the URLs that produced its first paint (CACHE_URLS) because
 * a service worker cannot see requests made before it took control.
 */

const VERSION = "v15";
const CACHE = `photo-editor-shell-${VERSION}`;
const SHELL = [
  "/",
  "/index.html",
  "/metadata.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
];

const DEV = new URL(self.location.href).searchParams.get("mode") === "dev";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            const response = await fetch(url, { cache: "reload" });
            if (response.ok) await cache.put(url, response);
          } catch {
            // A missing optional shell file must not block installation.
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("photo-editor-shell-") && key !== CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "CACHE_URLS" || !Array.isArray(data.urls)) return;

  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        data.urls.map(async (raw) => {
          let url;
          try {
            url = new URL(raw, self.location.origin);
          } catch {
            return;
          }
          if (url.origin !== self.location.origin) return;
          if (url.pathname.startsWith("/@vite/client") || url.pathname.startsWith("/__vite")) return;
          try {
            const existing = await cache.match(url.href);
            if (existing) return;
            // Vite serves CSS as a JS module unless the request accepts CSS.
            const headers = url.pathname.endsWith(".css")
              ? { accept: "text/css,*/*;q=0.1" }
              : undefined;
            const response = await fetch(url.href, { cache: "reload", headers });
            if (response.ok) await cache.put(url.href, response);
          } catch {
            // Offline already: keep whatever the install step cached.
          }
        }),
      );
    })(),
  );
});

function isDevModule(url) {
  return (
    url.pathname.startsWith("/src/") ||
    url.pathname.startsWith("/@vite/") ||
    url.pathname.startsWith("/@fs/") ||
    url.pathname.startsWith("/node_modules/")
  );
}

async function tolerantMatch(cache, request) {
  return (
    (await cache.match(request)) ||
    (await cache.match(request, { ignoreSearch: true, ignoreVary: true }))
  );
}

async function networkFirst(request, cache) {
  try {
    const response = await fetch(request);
    if (response && response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await tolerantMatch(cache, request);
    if (cached) return cached;
    throw new Error("Offline and not cached");
  }
}

async function cacheFirst(request, cache) {
  const cached = await tolerantMatch(cache, request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const editorPath = url.pathname === "/" || url.pathname === "/index.html";
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            // Cache the page under its own URL. Only the editor aliases its two
            // entry paths; tool pages keep their own entries.
            await cache.put(request, response.clone());
            if (editorPath) {
              await cache.put("/index.html", response.clone());
              await cache.put("/", response.clone());
            }
          }
          return response;
        } catch {
          return (
            (await tolerantMatch(cache, request)) ||
            (await cache.match("/index.html")) ||
            (await cache.match("/")) ||
            Response.error()
          );
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        if (DEV && isDevModule(url)) return await networkFirst(request, cache);
        return await cacheFirst(request, cache);
      } catch {
        return (
          (await tolerantMatch(cache, request)) ||
          Response.error()
        );
      }
    })(),
  );
});
