import { chromium } from "playwright-core";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const URL = process.env.APP_URL || "http://localhost:5173/";

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();

const errors = [];
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error" && !/ERR_INTERNET_DISCONNECTED|net::ERR/.test(message.text())) {
    errors.push(`console: ${message.text()}`);
  }
});

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const PHOTO_SPECS = [
  { name: "garden.png", label: "GARDEN", w: 1200, h: 800, a: "#2f5d2a", b: "#e0a63c", dot: "#fff3c4" },
  { name: "blue.png", label: "BLUE", w: 1200, h: 800, a: "#0b2f7a", b: "#6cc4ff", dot: "#e6f5ff" },
  { name: "leaf.png", label: "LEAF", w: 1000, h: 800, a: "#0d5c43", b: "#b8f0c8", dot: "#f3ffe9" },
  { name: "mango.png", label: "MANGO", w: 1200, h: 760, a: "#a83c00", b: "#ffd166", dot: "#fff7db" },
  { name: "teal.png", label: "TEAL", w: 1100, h: 800, a: "#07555c", b: "#86e7e2", dot: "#ecffff" },
  { name: "plum.png", label: "PLUM", w: 1000, h: 760, a: "#3f1762", b: "#d8a0ff", dot: "#f8ebff" },
];

async function makePng(spec) {
  const base64 = await page.evaluate((s) => {
    const canvas = document.createElement("canvas");
    canvas.width = s.w;
    canvas.height = s.h;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, s.w, s.h);
    gradient.addColorStop(0, s.a);
    gradient.addColorStop(1, s.b);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, s.w, s.h);
    // A few bright shapes so the edit visibly changes the preview pixels.
    ctx.fillStyle = s.dot;
    ctx.beginPath();
    ctx.arc(s.w * 0.72, s.h * 0.34, Math.min(s.w, s.h) * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.fillRect(s.w * 0.08, s.h * 0.68, s.w * 0.5, s.h * 0.13);
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${Math.round(s.h * 0.075)}px sans-serif`;
    ctx.fillText(s.label, s.w * 0.1, s.h * 0.78);
    return canvas.toDataURL("image/png").split(",")[1];
  }, spec);
  return Buffer.from(base64, "base64");
}

async function buildFiles(specs) {
  const files = [];
  for (const spec of specs) {
    const buffer = await makePng(spec);
    files.push({ name: spec.name, type: "image/png", base64: buffer.toString("base64") });
  }
  return files;
}

const dropFiles = (files) =>
  page.evaluate((items) => {
    const transfer = new DataTransfer();
    for (const item of items) {
      const binary = atob(item.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      transfer.items.add(new File([bytes], item.name, { type: item.type }));
    }
    window.dispatchEvent(
      new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }),
    );
  }, files);

const setRange = async (selector, value) => {
  await page.evaluate(
    ({ selector, value }) => {
      const input = document.querySelector(selector);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { selector, value },
  );
};

const signature = () =>
  page.evaluate(() => {
    const canvas = document.querySelector("#view");
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 2166136261;
    for (let i = 0; i < data.length; i += 97) hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
    return hash;
  });

const waitStatus = (text, timeout = 20000) =>
  page.waitForFunction(
    (needle) => document.querySelector("#status").textContent.includes(needle),
    text,
    { timeout },
  );

// Keyed toasts are updated in place, so the newest message is not always the
// last element in the stack. Match any visible toast instead.
const waitToast = (pattern, timeout = 5000) =>
  page.waitForFunction(
    (source) =>
      [...document.querySelectorAll(".toast")].some((item) =>
        new RegExp(source).test(item.textContent ?? ""),
      ),
    pattern,
    { timeout },
  );

const cardInfo = () =>
  page.evaluate(() => ({
    count: document.querySelectorAll("#photoStrip .photo-card").length,
    libraryCount: document.querySelector("#libraryCount").textContent,
    libraryVisible: !document.querySelector("#library").hidden,
    bodyHasLibrary: document.body.classList.contains("has-library"),
    hint: document.querySelector("#libraryHint").textContent,
    selectAll: {
      checked: document.querySelector("#selectAllPhotos").checked,
      indeterminate: document.querySelector("#selectAllPhotos").indeterminate,
      disabled: document.querySelector("#selectAllPhotos").disabled,
    },
    cards: [...document.querySelectorAll("#photoStrip .photo-card")].map((card) => ({
      id: card.dataset.id,
      name: card.querySelector(".photo-name")?.textContent ?? "",
      meta: card.querySelector(".photo-meta")?.textContent ?? "",
      checked: card.querySelector(".photo-check")?.checked ?? false,
      active: card.classList.contains("active"),
      selected: card.classList.contains("selected"),
      thumbReady: !!card.querySelector(".photo-thumb img:not([hidden])"),
    })),
  }));

const readCaches = () =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        let local = null;
        try {
          local = JSON.parse(localStorage.getItem("photo-editor:copied-preset:v1") ?? "null");
        } catch {
          local = null;
        }
        const finish = (idb) => resolve({ local, idb });
        const request = indexedDB.open("photo-editor");
        request.onerror = () => finish(null);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(["copiedPreset", "library"], "readonly");
          const presetGet = tx.objectStore("copiedPreset").get("current");
          const libGet = tx.objectStore("library").getAll();
          tx.oncomplete = () => {
            let idb = null;
            try {
              idb = presetGet.result ? JSON.parse(presetGet.result.json) : null;
            } catch {
              idb = null;
            }
            const entries = (libGet.result ?? []).map((record) => {
              const project = JSON.parse(record.json);
              return {
                id: record.id,
                selected: record.selected,
                name: project.name,
                ops: project.layers?.[0]?.ops ?? [],
              };
            });
            finish({ preset: idb, entries });
          };
          tx.onerror = () => finish(null);
        };
      }),
  );

const cardIdFor = (name) =>
  page.evaluate((needle) => {
    const card = [...document.querySelectorAll("#photoStrip .photo-card")].find(
      (item) => item.querySelector(".photo-name")?.textContent === needle,
    );
    return card?.dataset.id ?? null;
  }, name);

const openCard = async (name) => {
  const id = await cardIdFor(name);
  assert(id, `missing card ${name}`);
  if (!(await page.evaluate((cardId) => document.querySelector(`.photo-card[data-id="${cardId}"]`).classList.contains("active"), id))) {
    await page.click(`.photo-card[data-id="${id}"] .photo-open`);
  }
  await waitStatus(name);
  await page.waitForTimeout(450);
  return id;
};

const results = {};
try {
  await page.goto(URL, { waitUntil: "load" });
  await page.locator("#emptyImport").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");

  results.empty = await page.evaluate(() => ({
    trayHidden: document.querySelector("#library").hidden,
    libraryCount: document.querySelector("#libraryCount").textContent,
    copyLabel: document.querySelector("#copyPresetLabel").textContent.trim(),
    copyMode: document.querySelector("#copyPreset").dataset.mode,
  }));
  assert(results.empty.trayHidden === true, "tray should be hidden before importing");
  assert(results.empty.copyLabel === "Copy Preset", "menu should start with Copy Preset");

  // --- 1. multi-file drop fills the Photos tray ---
  const allFiles = await buildFiles(PHOTO_SPECS);
  await dropFiles(allFiles.slice(0, 4));
  await waitStatus("garden");
  await page.waitForFunction(() => document.querySelectorAll("#photoStrip .photo-card").length === 4);
  await page.waitForFunction(
    () => document.querySelectorAll("#photoStrip .photo-thumb img:not([hidden])").length === 4,
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(300);
  results.afterDrop = await cardInfo();
  await waitToast("Imported 4 photos");
  results.afterDropToasts = await page.evaluate(() =>
    [...document.querySelectorAll(".toast")].map((item) => item.textContent ?? ""),
  );
  assert(results.afterDrop.libraryVisible && results.afterDrop.count === 4, "four photos should be in the tray");
  assert(results.afterDrop.bodyHasLibrary, "body should flag the tray for layout");
  assert(results.afterDrop.cards.every((card) => card.checked), "new photos start selected");
  assert(results.afterDrop.selectAll.checked, "select all should start checked");
  assert(results.afterDrop.cards[0].active && results.afterDrop.cards[0].name === "garden", "first file opens");
  assert(
    results.afterDropToasts.some((text) => /Imported 4 photos/.test(text)),
    "multi import should summarise the batch",
  );

  // Copying before any edit warns instead of caching an empty preset.
  await page.click("#projectMenu > summary");
  await page.waitForFunction(() => document.querySelector("#projectMenu").open);
  await page.click("#copyPreset");
  await waitToast("nothing to copy yet");
  results.zeroEditCopy = await page.evaluate(() => ({
    label: document.querySelector("#copyPresetLabel").textContent.trim(),
    mode: document.querySelector("#copyPreset").dataset.mode,
    meta: document.querySelector("#copyPreset").dataset.meta ?? "",
    menuOpen: document.querySelector("#projectMenu").open,
    toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent ?? ""),
    cached: localStorage.getItem("photo-editor:copied-preset:v1"),
  }));
  assert(results.zeroEditCopy.label === "Copy Preset" && results.zeroEditCopy.mode === "copy", "zero-edit copy must not switch to Paste");
  assert(results.zeroEditCopy.meta === "" && results.zeroEditCopy.cached === null, "zero-edit copy must not cache anything");
  assert(results.zeroEditCopy.toasts.some((text) => /nothing to copy yet/.test(text)), "zero-edit copy should warn");
  await page.click("#projectMenu > summary");
  await page.waitForFunction(() => !document.querySelector("#projectMenu").open);

  // --- 2. edit the first photo (exposure + vivid look = 2 ops) ---
  await setRange("#adj-exposure", "0.8");
  await waitStatus("1 edit");
  await page.click("#tab-filters");
  await page.click('.filter-card[data-filter="vivid"] .filter-apply');
  await waitStatus("2 edits");
  await page.waitForTimeout(450);
  await page.click("#tab-adjust");
  results.afterEdit = await cardInfo();
  assert(results.afterEdit.cards[0].meta === "2 edits", "active card should show 2 edits");

  // --- 3. More → Copy Preset turns into Paste Preset and caches offline ---
  await page.click("#projectMenu > summary");
  await page.waitForFunction(() => document.querySelector("#projectMenu").open);
  results.menuBeforeCopy = await page.evaluate(() => ({
    label: document.querySelector("#copyPresetLabel").textContent.trim(),
    mode: document.querySelector("#copyPreset").dataset.mode,
    meta: document.querySelector("#copyPreset").dataset.meta ?? "",
    recopyHidden: document.querySelector("#recopyPreset").hidden,
    copyVisible: !!document.querySelector("#copyPreset").offsetHeight,
  }));
  assert(results.menuBeforeCopy.label === "Copy Preset" && results.menuBeforeCopy.mode === "copy", "Copy Preset should be shown first");
  assert(results.menuBeforeCopy.copyVisible, "Copy Preset must be visible inside the More menu");

  await page.click("#copyPreset");
  await page.waitForFunction(() => document.querySelector("#copyPresetLabel").textContent.trim() === "Paste Preset");
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open("photo-editor");
        request.onerror = () => resolve(false);
        request.onsuccess = () => {
          const get = request.result.transaction("copiedPreset", "readonly").objectStore("copiedPreset").get("current");
          get.onsuccess = () => resolve(!!get.result?.json);
          get.onerror = () => resolve(false);
        };
      }),
  );
  await waitToast("Preset copied · 2 edits cached for offline use");
  results.afterCopy = await page.evaluate(() => ({
    menuOpen: document.querySelector("#projectMenu").open,
    label: document.querySelector("#copyPresetLabel").textContent.trim(),
    mode: document.querySelector("#copyPreset").dataset.mode,
    meta: document.querySelector("#copyPreset").dataset.meta ?? "",
    recopyHidden: document.querySelector("#recopyPreset").hidden,
    recopyVisible: !!document.querySelector("#recopyPreset").offsetHeight,
    toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent ?? ""),
    hint: document.querySelector("#libraryHint").textContent,
  }));
  assert(results.afterCopy.menuOpen, "menu should stay open to show Paste Preset");
  assert(results.afterCopy.label === "Paste Preset" && results.afterCopy.mode === "paste", "button should switch to Paste Preset");
  assert(results.afterCopy.meta === "2 edits", "preset badge should count edits");
  assert(results.afterCopy.recopyHidden && !results.afterCopy.recopyVisible, "re-copy helper should be hidden while its source is open");
  assert(results.afterCopy.toasts.some((text) => /Preset copied · 2 edits cached for offline use/.test(text)), "copy toast should mention offline cache");
  const cacheAfterCopy = await readCaches();
  results.cacheAfterCopy = {
    localOps: cacheAfterCopy.local?.ops?.map((op) => op.kind) ?? [],
    idbOps: cacheAfterCopy.idb?.preset?.ops?.map((op) => op.kind) ?? [],
    sourceName: cacheAfterCopy.local?.sourceName ?? "",
    exposure: cacheAfterCopy.local?.ops?.[0]?.params?.exposure ?? null,
  };
  assert(cacheAfterCopy.local?.ops?.length === 2, "localStorage mirror should hold both ops");
  assert(cacheAfterCopy.idb?.preset?.ops?.length === 2, "IndexedDB should hold the copied preset");
  assert(cacheAfterCopy.local.ops[0].params.exposure === 0.8, "preset should capture exposure");
  await page.screenshot({ path: "docs/preset-01-copy-menu.png" });

  // Close the menu, then keep editing the first photo: cache follows live.
  await page.mouse.click(24, 320);
  await page.waitForFunction(() => !document.querySelector("#projectMenu").open);
  await setRange("#adj-exposure", "1.1");
  await page.waitForTimeout(500);
  const liveCache = await readCaches();
  results.liveSync = {
    localExposure: liveCache.local?.ops?.[0]?.params?.exposure ?? null,
    idbExposure: liveCache.idb?.preset?.ops?.[0]?.params?.exposure ?? null,
    ops: liveCache.local?.ops?.length ?? 0,
  };
  assert(liveCache.local?.ops?.[0]?.params?.exposure === 1.1, "cached preset should follow further edits");
  assert(liveCache.idb?.preset?.ops?.[0]?.params?.exposure === 1.1, "IndexedDB preset should follow further edits");

  // --- 4. Add photos button appends two more without leaving the first photo ---
  const chooserPromise = page.waitForEvent("filechooser");
  await page.click("#libraryAdd");
  const chooser = await chooserPromise;
  await chooser.setFiles(
    allFiles.slice(4).map((item) => ({
      name: item.name,
      mimeType: item.type,
      buffer: Buffer.from(item.base64, "base64"),
    })),
  );
  await page.waitForFunction(() => document.querySelectorAll("#photoStrip .photo-card").length === 6);
  await page.waitForFunction(
    () => document.querySelectorAll("#photoStrip .photo-thumb img:not([hidden])").length === 6,
    null,
    { timeout: 15000 },
  );
  await waitStatus("garden");
  await waitStatus("2 edits");
  await page.waitForTimeout(300);
  results.afterAdd = await cardInfo();
  await waitToast("Added 2 photos to the tray");
  results.afterAddToasts = await page.evaluate(() =>
    [...document.querySelectorAll(".toast")].map((item) => item.textContent ?? ""),
  );
  assert(results.afterAdd.count === 6 && results.afterAdd.libraryCount === "6", "tray should list six photos");
  assert(results.afterAdd.cards.find((card) => card.name === "garden")?.active, "Add photos must not switch the open photo");
  assert(results.afterAdd.cards.every((card) => card.checked), "added photos join the selection");
  assert(
    results.afterAddToasts.some((text) => /Added 2 photos to the tray/.test(text)),
    "add-to-tray toast",
  );

  // Raw signature of blue.png before any preset is pasted onto it.
  await openCard("blue");
  await waitStatus("0 edits");
  const rawBlue = await signature();

  // Back to the edited source (garden.png).
  await openCard("garden");
  await waitStatus("2 edits");
  await page.waitForTimeout(250);

  // --- 5. Partial selection, select all, zero-selection warning and batch paste ---
  const blueId = await cardIdFor("blue");
  await page.click(`.photo-card[data-id="${blueId}"] .photo-check`);
  await page.waitForTimeout(120);
  results.partialSelection = await cardInfo();
  assert(
    results.partialSelection.cards.find((card) => card.name === "blue")?.checked === false &&
      results.partialSelection.cards.filter((card) => card.checked).length === 5,
    "one checkbox click should deselect only that photo",
  );
  assert(
    results.partialSelection.selectAll.indeterminate && !results.partialSelection.selectAll.checked,
    "select all should show the indeterminate state for a partial selection",
  );
  assert(/Preset ready · 5 of 6 selected/.test(results.partialSelection.hint), "hint should count partial selection");
  await page.click("#selectAllPhotos"); // indeterminate → select all
  await page.waitForFunction(() => [...document.querySelectorAll(".photo-check")].every((c) => c.checked));
  await page.waitForTimeout(100);
  await page.click("#selectAllPhotos"); // uncheck all
  await page.waitForTimeout(150);
  results.noneSelected = await cardInfo();
  assert(results.noneSelected.cards.every((card) => !card.checked), "select all off should clear every checkbox");
  assert(/Preset copied/.test(results.noneSelected.hint), "hint should ask for a selection");

  await page.click("#projectMenu > summary");
  await page.click("#copyPreset"); // Paste Preset with zero selected
  await waitToast("Select at least one photo");
  await page.waitForTimeout(100);
  results.zeroSelection = await page.evaluate(() => ({
    toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent ?? ""),
    busy: document.body.classList.contains("batch-busy"),
    progressState: document.querySelector("#batchProgress").dataset.state ?? "",
    progressHidden: document.querySelector("#batchProgress").hidden,
    menuOpen: document.querySelector("#projectMenu").open,
  }));
  assert(results.zeroSelection.toasts.some((text) => /Select at least one photo/.test(text)), "zero selection needs a warning");
  assert(!results.zeroSelection.busy, "no batch should start with zero selected");

  await page.click("#selectAllPhotos"); // select all
  await page.waitForTimeout(150);
  results.allSelected = await cardInfo();
  assert(results.allSelected.cards.every((card) => card.checked), "select all on should tick every checkbox");
  assert(results.allSelected.selectAll.checked && !results.allSelected.selectAll.indeterminate, "select all should be fully checked");
  assert(/Preset ready · 6 of 6 selected/.test(results.allSelected.hint), "hint should show six selected");

  // Record every visible progress state while the batch runs.
  await page.evaluate(() => {
    window.__progressLog = [];
    const bar = document.querySelector("#batchProgress");
    const record = () => {
      const entry = {
        hidden: bar.hidden,
        state: bar.dataset.state ?? "",
        label: document.querySelector("#batchProgressLabel").textContent,
        count: document.querySelector("#batchProgressCount").textContent,
        fill: document.querySelector("#batchProgressFill").style.width,
        now: document.querySelector("#batchProgressTrack").getAttribute("aria-valuenow"),
        busy: document.body.classList.contains("batch-busy"),
        toolbarInert: document.querySelector(".toolbar").hasAttribute("inert"),
        panelInert: document.querySelector(".panel").hasAttribute("inert"),
        checksDisabled: [...document.querySelectorAll(".photo-check")].every((c) => c.disabled),
      };
      const last = window.__progressLog[window.__progressLog.length - 1];
      if (!last || JSON.stringify(last) !== JSON.stringify(entry)) window.__progressLog.push(entry);
    };
    const observer = new MutationObserver(record);
    observer.observe(bar, { attributes: true, childList: true, subtree: true, characterData: true });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    record();
  });

  await page.click("#projectMenu > summary");
  await page.click("#copyPreset");
  await page.waitForFunction(() => window.__progressLog.some((item) => item.busy), null, { timeout: 5000 });
  try {
    await page.screenshot({ path: "docs/preset-02-batch-progress.png", timeout: 1500 });
  } catch {
    // The screenshot is documentation only; a slow frame must not fail the run.
  }
  await page.waitForFunction(
    () =>
      document.querySelector("#batchProgress").dataset.state === "done" &&
      !document.body.classList.contains("batch-busy"),
    null,
    { timeout: 30000 },
  );
  await page.waitForTimeout(150);

  results.batch = await page.evaluate(() => ({
    log: window.__progressLog,
    final: {
      hidden: document.querySelector("#batchProgress").hidden,
      state: document.querySelector("#batchProgress").dataset.state,
      label: document.querySelector("#batchProgressLabel").textContent,
      count: document.querySelector("#batchProgressCount").textContent,
      fill: document.querySelector("#batchProgressFill").style.width,
      now: document.querySelector("#batchProgressTrack").getAttribute("aria-valuenow"),
      busy: document.body.classList.contains("batch-busy"),
      toolbarInert: document.querySelector(".toolbar").hasAttribute("inert"),
      panelInert: document.querySelector(".panel").hasAttribute("inert"),
      toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent),
    },
  }));
  results.batchCards = await cardInfo();
  const running = results.batch.log.filter((item) => item.busy);
  const nows = [...new Set(results.batch.log.filter((item) => item.busy).map((item) => Number(item.now)))];
  results.batchSummary = {
    logLength: results.batch.log.length,
    runningSamples: running.length,
    progressValues: nows,
    sawRunningLabel: running.some((item) => /Applying preset/.test(item.label)),
    sawLockedControls: running.some((item) => item.toolbarInert && item.panelInert && item.checksDisabled),
  };
  assert(results.batchSummary.sawRunningLabel, "progress bar should show an Applying preset label while running");
  assert(results.batchSummary.sawLockedControls, "editing controls should be locked while the batch runs");
  assert(new Set(nows).size >= 3, "progress bar should advance through multiple steps");
  assert(results.batch.final.state === "done" && results.batch.final.fill === "100%", "progress bar should finish at 100%");
  assert(results.batch.final.count === "6 / 6", "progress count should reach 6 / 6");
  assert(results.batch.final.label === "Preset applied · 5 photos · 1 already matched", `unexpected final label: ${results.batch.final.label}`);
  assert(/Preset pasted · 5 photos · 1 already matched/.test(results.batch.final.toasts.join(" | ")), "batch toast should summarise applied and skipped");
  assert(results.batch.final.hidden === false, "finished progress bar stays briefly for confirmation");
  assert(!results.batch.final.busy && !results.batch.final.toolbarInert && !results.batch.final.panelInert, "controls unlock after the batch");
  assert(results.batchCards.cards.every((card) => card.meta === "2 edits"), "every tray photo should show 2 edits");

  // --- 6. Stored library really carries the preset ops for every photo ---
  const storedAfterBatch = await readCaches();
  results.storedLibrary = (storedAfterBatch.idb?.entries ?? [])
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => ({
      name: entry.name,
      selected: entry.selected,
      kinds: entry.ops.map((op) => op.kind),
      exposure: entry.ops.find((op) => op.kind === "adjust")?.params?.exposure ?? null,
      look: entry.ops.find((op) => op.kind === "filter")?.preset ?? null,
      opIds: entry.ops.map((op) => op.id),
    }));
  assert(results.storedLibrary.length === 6, "six library records should be stored in IndexedDB");
  assert(
    results.storedLibrary.every(
      (entry) =>
        entry.kinds.join(",") === "adjust,filter" &&
        entry.exposure === 1.1 &&
        entry.look === "vivid" &&
        entry.selected,
    ),
    "every stored photo should carry the copied adjust + vivid ops",
  );
  const allOpIds = results.storedLibrary.flatMap((entry) => entry.opIds);
  assert(new Set(allOpIds).size === allOpIds.length, "fresh op ids should be generated per photo");

  // --- 7. Open a pasted photo: pixels changed, per-image undo/redo works ---
  await openCard("blue");
  await waitStatus("2 edits");
  await page.waitForTimeout(350);
  const editedBlue = await signature();
  results.blueAfterPaste = {
    status: await page.textContent("#status"),
    edits: (await cardInfo()).cards.find((card) => card.name === "blue")?.meta,
    changed: editedBlue !== rawBlue,
    undoDisabled: await page.locator("#undo").isDisabled(),
    redoDisabled: await page.locator("#redo").isDisabled(),
  };
  assert(results.blueAfterPaste.edits === "2 edits", "blue card should show the pasted edits");
  assert(results.blueAfterPaste.changed, "pasting the preset should visibly change blue.png");
  assert(results.blueAfterPaste.undoDisabled === false, "pasted edits must be undoable");

  await page.click("#undo");
  await waitStatus("0 edits");
  await page.waitForTimeout(450);
  const undoneBlue = await signature();
  results.blueUndo = {
    status: await page.textContent("#status"),
    rawRestored: undoneBlue === rawBlue,
    redoDisabled: await page.locator("#redo").isDisabled(),
  };
  assert(results.blueUndo.rawRestored, "undo should restore the original pixels");
  assert(results.blueUndo.redoDisabled === false, "undo should allow redo");

  await page.click("#redo");
  await waitStatus("2 edits");
  await page.waitForTimeout(350);
  results.blueRedo = {
    status: await page.textContent("#status"),
    matchesEdited: (await signature()) === editedBlue,
  };
  assert(results.blueRedo.matchesEdited, "redo should restore the pasted look");

  // --- 7b. Re-copy from a different edited photo ---
  await page.click("#projectMenu > summary");
  await page.waitForFunction(() => document.querySelector("#projectMenu").open);
  results.recopyMenu = await page.evaluate(() => ({
    hidden: document.querySelector("#recopyPreset").hidden,
    visible: document.querySelector("#recopyPreset").offsetHeight > 0,
    label: document.querySelector("#copyPresetLabel").textContent.trim(),
    text: document.querySelector("#recopyPreset").textContent.trim(),
  }));
  assert(
    !results.recopyMenu.hidden && results.recopyMenu.visible && results.recopyMenu.label === "Paste Preset",
    "an edited non-source photo should offer Copy preset from this photo",
  );
  await page.click("#recopyPreset");
  await page.waitForFunction(
    () => {
      try {
        return JSON.parse(localStorage.getItem("photo-editor:copied-preset:v1") ?? "null")?.sourceName === "blue";
      } catch {
        return false;
      }
    },
    null,
    { timeout: 5000 },
  );
  await waitToast("Preset updated · 2 edits cached for offline use");
  results.recopied = await page.evaluate(() => ({
    menuOpen: document.querySelector("#projectMenu").open,
    label: document.querySelector("#copyPresetLabel").textContent.trim(),
    meta: document.querySelector("#copyPreset").dataset.meta ?? "",
    toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent ?? ""),
  }));
  assert(!results.recopied.menuOpen, "re-copying should close the More menu");
  assert(results.recopied.label === "Paste Preset" && results.recopied.meta === "2 edits", "re-copied preset should stay ready");
  assert(results.recopied.toasts.some((text) => /Preset updated · 2 edits cached for offline use/.test(text)), "re-copy toast should confirm the update");

  // Leave blue.png with zero edits so the offline reload has real work to do.
  await page.click("#undo");
  await waitStatus("0 edits");
  await page.waitForTimeout(500);

  // --- 8. Offline reload restores tray, selection and cached preset ---
  let controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
  if (!controlled) {
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
    controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
  }
  if (!controlled) {
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
    await waitStatus("blue");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  }

  await context.setOffline(true);
  await page.reload({ waitUntil: "load", timeout: 30000 });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true", null, { timeout: 20000 });
  await waitStatus("blue");
  await waitStatus("0 edits");
  await page.waitForFunction(() => document.querySelectorAll("#photoStrip .photo-card").length === 6, null, { timeout: 15000 });
  await page.waitForFunction(
    () => document.querySelectorAll("#photoStrip .photo-thumb img:not([hidden])").length >= 5,
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(300);
  results.offlineReload = await cardInfo();
  results.offlineNav = await page.evaluate(() => ({
    online: navigator.onLine,
    badge: document.querySelector("#offlineBadge").textContent,
    badgeVisible: !document.querySelector("#offlineBadge").hidden,
    copiedPresetLocal: !!localStorage.getItem("photo-editor:copied-preset:v1"),
  }));
  assert(results.offlineNav.online === false, "context should be offline");
  assert(results.offlineReload.count === 6 && results.offlineReload.libraryCount === "6", "offline reload should restore all six tray photos");
  assert(results.offlineReload.cards.every((card) => card.checked), "selection should persist across reloads");
  assert(results.offlineReload.hint.includes("Preset ready"), "offline reload should keep the copied preset ready");
  assert(results.offlineNav.copiedPresetLocal, "preset cache should survive offline reload");

  await page.click("#projectMenu > summary");
  await page.waitForFunction(() => document.querySelector("#projectMenu").open);
  results.offlineMenu = await page.evaluate(() => ({
    label: document.querySelector("#copyPresetLabel").textContent.trim(),
    mode: document.querySelector("#copyPreset").dataset.mode,
    meta: document.querySelector("#copyPreset").dataset.meta ?? "",
  }));
  assert(results.offlineMenu.label === "Paste Preset" && results.offlineMenu.mode === "paste", "cached preset should still show Paste Preset offline");
  assert(results.offlineMenu.meta === "2 edits", "cached preset badge should survive reload");

  await page.click("#copyPreset");
  await page.waitForFunction(
    () =>
      document.querySelector("#batchProgress").dataset.state === "done" &&
      !document.body.classList.contains("batch-busy"),
    null,
    { timeout: 30000 },
  );
  await page.waitForTimeout(250);
  results.offlinePaste = await page.evaluate(() => ({
    label: document.querySelector("#batchProgressLabel").textContent,
    count: document.querySelector("#batchProgressCount").textContent,
    fill: document.querySelector("#batchProgressFill").style.width,
    toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent),
    status: document.querySelector("#status").textContent,
  }));
  assert(results.offlinePaste.label === "Preset applied · 1 photo · 5 already matched", `unexpected offline label: ${results.offlinePaste.label}`);
  assert(results.offlinePaste.status.includes("2 edits") && results.offlinePaste.status.includes("blue"), "active blue.png should gain the preset offline");
  await page.waitForTimeout(350);
  results.offlinePaste.matchesOnlineEdit = (await signature()) === editedBlue;
  assert(results.offlinePaste.matchesOnlineEdit, "offline paste should render the same edited pixels as online");

  // Per-image undo seeded across reload for a batch-applied inactive photo.
  await page.click("#undo");
  await waitStatus("0 edits");
  await page.waitForTimeout(450);
  results.offlineUndo = {
    rawRestored: (await signature()) === rawBlue,
    status: await page.textContent("#status"),
  };
  assert(results.offlineUndo.rawRestored, "undo after offline batch paste should restore the original");

  // --- 9. Remove a photo from the tray, then remove the rest ---
  await context.setOffline(false);
  const gardenId = await cardIdFor("garden");
  await openCard("garden");
  await page.click("#removeImage");
  await page.waitForFunction(() => document.querySelector("#confirm").open);
  results.removeDialog = await page.textContent("#confirmBody");
  await page.click("#confirmOk");
  await page.waitForFunction(() => document.querySelectorAll("#photoStrip .photo-card").length === 5);
  await page.waitForTimeout(400);
  results.afterRemoveOne = await cardInfo();
  assert(results.afterRemoveOne.count === 5, "removing one photo should keep the other five");
  assert(results.afterRemoveOne.cards.every((card) => card.name !== "garden"), "removed photo should leave the tray");
  assert(results.afterRemoveOne.cards.some((card) => card.active), "another photo should open after removal");
  assert(await page.evaluate(() => !!document.querySelector("#view").width), "preview should still be alive");
  assert(results.afterRemoveOne.libraryVisible, "tray should stay visible while photos remain");
  results.gardenStillInDb = await readCaches().then((c) => c.idb?.entries?.some((entry) => entry.name === "garden") ?? null);
  assert(results.gardenStillInDb === false, "removed photo should be deleted from IndexedDB");

  results.errors = errors;
  assert(errors.length === 0, `page errors: ${errors.join("; ")}`);
  console.log(JSON.stringify(results, null, 2));
  console.log("PASS: Copy/Paste Preset caches offline, batches selected photos with a progress bar and per-photo undo");
} finally {
  await browser.close();
}
