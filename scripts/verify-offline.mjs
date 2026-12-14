import { chromium } from "playwright-core";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const URL = process.env.APP_URL || "http://localhost:5173/";

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  colorScheme: "dark",
});
const page = await context.newPage();
const errors = [];
const workers = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("worker", (worker) => workers.push(worker.url()));
page.on("console", (message) => {
  if (message.type() !== "error") return;
  const text = message.text();
  if (/WebSocket|ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR/i.test(text)) return;
  if (/@vite\/client|Vite server/i.test(text)) return;
  errors.push(text);
});

const result = {};

// Every tool is visible in the tray, so selecting one is a single click.
const pickTool = async (id) => {
  await page.locator(`#${id}`).click();
  await page.waitForTimeout(120);
};

try {
  await page.goto(URL, { waitUntil: "load" });
  await page.locator("#emptyImport").waitFor();

  // The worker must be ready before the page is declared offline-capable.
  await page.waitForSelector("#offlineBadge:not([hidden])", { timeout: 20000 });
  result.badgeOnline = await page.textContent("#offlineBadge");
  result.manifestHref = await page.getAttribute('link[rel="manifest"]', "href");
  result.manifest = await page.evaluate(async () => {
    const response = await fetch("/manifest.json");
    const manifest = await response.json();
    return {
      name: manifest.name,
      display: manifest.display,
      start_url: manifest.start_url,
      icons: manifest.icons.map((icon) => `${icon.sizes}:${icon.purpose}`),
    };
  });
  result.serviceWorkerScope = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return {
      scope: registration.scope,
      active: !!registration.active,
      controlled: !!navigator.serviceWorker.controller,
    };
  });
  await page.screenshot({ path: "docs/m3-01-offline-ready.png" });

  // Import a small, busy image.
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 420;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 640, 420);
    gradient.addColorStop(0, "#f59e0b");
    gradient.addColorStop(0.55, "#6d28d9");
    gradient.addColorStop(1, "#0f766e");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 640, 420);

    ctx.fillStyle = "rgba(255,255,255,0.22)";
    for (let i = 0; i < 8; i += 1) {
      ctx.beginPath();
      ctx.arc(90 + i * 70, 90 + (i % 3) * 45, 28, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(8,12,20,0.92)";
    ctx.fillRect(40, 300, 560, 84);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 44px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("OFFLINE EDIT", 320, 355);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "offline-sample.png", { type: "image/png" }));
    window.dispatchEvent(
      new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }),
    );
  });
  await page.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("offline-sample"),
  );
  await page.waitForTimeout(500);

  const signature = () =>
    page.evaluate(() => {
      const canvas = document.querySelector("#view");
      const data = canvas
        .getContext("2d")
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 2166136261;
      for (let i = 0; i < data.length; i += 89) hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
      return hash;
    });

  result.signatureBefore = await signature();

  await pickTool("tab-effects");
  await page.waitForTimeout(200);
  await page.click("#enhanceSection > summary");
  await page.locator("#enhanceStrength").evaluate((element) => {
    element.value = "80";
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const workerAppeared = page.waitForEvent("worker", { timeout: 20000 });
  await page.click("#enhanceApply");
  result.workerUrl = await workerAppeared.then(
    (worker) => worker.url(),
    () => null,
  );
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("photo-editor:project:v1");
    const project = raw ? JSON.parse(raw) : null;
    return project?.layers?.[0]?.ops?.some((op) => op.kind === "enhance");
  });
  await page.waitForTimeout(700);
  result.enhanceButtonLabel = await page.textContent("#enhanceApply");
  result.signatureAfter = await signature();
  result.enhanceChangedPixels = result.signatureAfter !== result.signatureBefore;
  result.statusWithEnhance = await page.textContent("#status");
  await page.screenshot({ path: "docs/m3-02-enhance-applied.png" });
  await page.locator(".panel").evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: "docs/m3-02b-enhance-panel.png" });

  // A licensed model file is stored as a blob in IndexedDB, not bundled.
  await page.click("#modelsSection > summary");
  await page.setInputFiles("#modelFile", {
    name: "example-licensed.onnx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("not a real model: storage plumbing check only"),
  });
  await page.waitForFunction(() => document.querySelector("#modelCount").textContent.includes("1 model file"));
  result.modelCountAfterAdd = await page.textContent("#modelCount");

  await page.click("#modelClear");
  await page.waitForFunction(() => document.querySelector("#confirm").open);
  result.modelClearDialog = await page.textContent("#confirmBody");
  await page.click("#confirmOk");
  await page.waitForFunction(() => document.querySelector("#modelCount").textContent.includes("No model files"));
  result.modelCountAfterClear = await page.textContent("#modelCount");

  // Slow the network down only after the cache is complete, then confirm that
  // the app's module graph and index are present in the Cache API.
  const cacheState = await page.evaluate(async () => {
    const names = await caches.keys();
    const name = names.find((entry) => entry.startsWith("photo-editor-shell-"));
    if (!name) return { name: null, entries: 0, hasApp: false, hasHtml: false };
    const cache = await caches.open(name);
    const keys = await cache.keys();
    const appKeys = keys.filter(
      (request) =>
        /\.(js|ts)(\?|$)/.test(request.url) && !request.url.includes("enhance.worker"),
    );
    const app = appKeys[0];
    const css = keys.find((request) => /\.css(\?|$)/.test(request.url));
    const appResponse = app ? await cache.match(app) : null;
    const cssResponse = css ? await cache.match(css) : null;
    const html = await cache.match(`${location.origin}/index.html`);
    return {
      name,
      entries: keys.length,
      hasApp: !!appResponse,
      hasHtml: !!html,
      hasCss: !!cssResponse,
      cssType: cssResponse?.headers.get("content-type") ?? null,
      appKey: app?.url ?? null,
      cssKey: css?.url ?? null,
    };
  });
  result.cache = cacheState;

  const projectInDb = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open("photo-editor");
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("projects", "readonly");
          const get = tx.objectStore("projects").get("current");
          get.onerror = () => resolve(null);
          get.onsuccess = () => {
            const record = get.result;
            if (!record?.json) {
              resolve(null);
              return;
            }
            const project = JSON.parse(record.json);
            resolve({
              name: project.name,
              ops: project.layers?.[0]?.ops?.map((op) => op.kind) ?? [],
              sourceIsDataUrl: !!project.layers?.[0]?.source?.startsWith("data:image/"),
            });
          };
        };
      }),
  );
  result.indexedDb = projectInDb;

  // Reload once online so the service worker controls the document, then cut
  // the network and reload again: HTML, JS, worker and layout come from cache.
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#offlineBadge:not([hidden])", { timeout: 20000 });
  }

  await context.setOffline(true);
  try {
    await page.reload({ waitUntil: "load", timeout: 30000 });
    await page.waitForSelector("#status", { timeout: 20000 });
    await page.waitForFunction(
      () => document.querySelector("#status").textContent.includes("offline-sample"),
      { timeout: 15000 },
    );
    result.offlineLoaded = await page.evaluate(() => ({
      status: document.querySelector("#status").textContent,
      canvas: {
        width: document.querySelector("#view").width,
        height: document.querySelector("#view").height,
      },
      badge: document.querySelector("#offlineBadge").textContent,
      badgeVisible: !document.querySelector("#offlineBadge").hidden,
      background: getComputedStyle(document.body).backgroundColor,
      navigatorOnline: navigator.onLine,
      ops:
        JSON.parse(localStorage.getItem("photo-editor:project:v1") ?? "null")?.layers?.[0]?.ops?.map(
          (op) => op.kind,
        ) ?? [],
    }));
    result.offlineSignature = await signature();
    result.offlineMatchesOnline = result.offlineSignature === result.signatureAfter;
    await page.screenshot({ path: "docs/m3-03-offline-reload.png" });
  } catch (error) {
    result.offlineError = error instanceof Error ? error.message : String(error);
    result.offlinePage = await page.evaluate(() => ({
      title: document.title,
      status: document.querySelector("#status")?.textContent ?? null,
      body: document.body?.innerText?.slice(0, 240) ?? null,
      hasAppShell: !!document.querySelector("#tabs"),
      controlled: "serviceWorker" in navigator ? !!navigator.serviceWorker.controller : false,
      online: navigator.onLine,
    })).catch(() => null);
  }

  result.workers = workers;
  result.errors = errors;
} finally {
  await context.setOffline(false).catch(() => {});
  await browser.close();
}

const checks = {
  badge: result.badgeOnline === "Offline ready",
  manifest: result.manifest?.display === "standalone" && result.manifest?.icons?.length >= 2,
  worker: !!result.workerUrl && result.enhanceChangedPixels,
  modelStorage: result.modelCountAfterAdd?.includes("1 model file"),
  cached: result.cache?.hasHtml && result.cache?.hasApp && result.cache?.hasCss && result.cache?.entries >= 7,
  cssCachedAsCss: !result.cache?.cssType || /text\/css/.test(result.cache.cssType),
  badgeOffline: result.offlineLoaded?.badgeVisible && /offline/i.test(result.offlineLoaded?.badge ?? ""),
  styledOffline: !!result.offlineLoaded?.background && result.offlineLoaded.background !== "rgba(0, 0, 0, 0)",
  idb: result.indexedDb?.ops?.includes("enhance") && result.indexedDb?.sourceIsDataUrl,
  offline: result.offlineLoaded?.status?.includes("offline-sample") && result.offlineLoaded?.canvas?.width > 1,
  offlinePixels: result.offlineMatchesOnline,
  noErrors: result.errors.length === 0,
};

console.log(JSON.stringify({ ...result, checks }, null, 2));
if (Object.values(checks).every(Boolean)) {
  console.log("PASS: offline shell, IndexedDB edits, model storage and worker enhance work");
} else {
  process.exitCode = 1;
}
