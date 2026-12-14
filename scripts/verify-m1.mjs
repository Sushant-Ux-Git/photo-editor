import { chromium } from "playwright-core";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const URL = "http://localhost:5173/";

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

const result = {};
const checksum = () =>
  page.evaluate(() => {
    const v = document.querySelector("#view");
    const ctx = v.getContext("2d");
    const data = ctx.getImageData(0, 0, v.width, v.height).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 149) sum = (sum * 31 + data[i]) % 1_000_000_007;
    return sum;
  });
const dialogOpen = (id) =>
  page.evaluate((sel) => document.querySelector(sel).open, id);
// Every tool is visible in the tray, so selecting one is a single click.
const pickTool = async (id) => {
  await page.click(`#${id}`);
  await page.waitForTimeout(120);
};

try {
  await page.goto(URL, { waitUntil: "load" });
  // the dev server can trigger a reload right after a source edit; settle first
  await page.waitForFunction(() => document.title.length > 0);
  await page.locator("#emptyImport").waitFor({ state: "visible" });
  result.title = await page.title();
  result.emptyShownBeforeImport = await page.locator("#empty").isVisible();
  result.emptyImportButtonVisible = await page.locator("#emptyImport").isVisible();
  result.slidersDisabledBeforeImport = await page.locator("#adj-exposure").isDisabled();
  await page.screenshot({ path: "docs/m1-10-empty-state.png" });

  // --- drag and drop import (the real drop listener, not the file picker) ---
  await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 400;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 640, 400);
    g.addColorStop(0, "#ff6a00");
    g.addColorStop(1, "#0a5cff");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 640, 400);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(120, 120, 400, 160);
    ctx.fillStyle = "#111111";
    ctx.font = "bold 44px sans-serif";
    ctx.fillText("M1 TEST", 236, 220);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const file = new File([blob], "sample.png", { type: "image/png" });

    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });

  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("sample"));
  await page.waitForTimeout(400);
  result.statusAfterDrop = await page.textContent("#status");
  result.dropzoneHiddenAfterDrop = await page.locator("#dropzone").isHidden();
  result.importButtonLabel = await page.textContent("#import");
  result.canvas = await page.evaluate(() => {
    const v = document.querySelector("#view");
    return { w: v.width, h: v.height };
  });
  result.importToast = await page.textContent(".toast");
  await page.screenshot({ path: "docs/m1-01-import.png" });

  // --- toolbar layout: help at the top right, format lives in the export dialog ---
  result.toolbar = await page.evaluate(() => {
    const bar = document.querySelector(".toolbar").getBoundingClientRect();
    const help = document.querySelector("#shortcutsBtn").getBoundingClientRect();
    const actions = document.querySelector(".toolbar-actions").getBoundingClientRect();
    const brand = document.querySelector(".brand").getBoundingClientRect();
    return {
      helpAtTopRight: Math.abs(bar.right - help.right) < 20,
      helpAboveActions: help.bottom <= actions.top + 1,
      brandLeftOfHelp: brand.left < help.left,
    };
  });
  result.formatSelectInToolbar = await page.locator("#format").count();

  // --- export picks format and resolution in a dialog ---
  await page.click("#export");
  await page.waitForFunction(() => document.querySelector("#exportDialog").open);
  result.exportFormats = await page.evaluate(() =>
    Array.from(document.querySelectorAll('input[name="exportFormat"]')).map((input) => input.value),
  );
  result.exportSizes = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#exportSize option")).map((option) => option.textContent),
  );
  result.exportMetaDefault = await page.textContent("#exportMeta");

  await page.check('input[name="exportFormat"][value="image/jpeg"]');
  await page.selectOption("#exportSize", "2");
  await page.waitForTimeout(120);
  result.exportMetaJpegHalf = await page.textContent("#exportMeta");
  await page.screenshot({ path: "docs/m1-13-export-dialog.png" });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#exportOk"),
  ]);
  result.exportFilename = download.suggestedFilename();
  await page.waitForTimeout(400);
  result.exportToast = await page.locator(".toast").last().textContent();
  result.exportDialogClosed = !(await dialogOpen("#exportDialog"));

  // --- narrow window: the help button keeps the top-right corner ---
  await page.setViewportSize({ width: 620, height: 900 });
  await page.waitForTimeout(300);
  result.narrowToolbar = await page.evaluate(() => {
    const bar = document.querySelector(".toolbar").getBoundingClientRect();
    const help = document.querySelector("#shortcutsBtn").getBoundingClientRect();
    const actions = document.querySelector(".toolbar-actions").getBoundingClientRect();
    return {
      helpAtTopRight: Math.abs(bar.right - help.right) < 20,
      actionsBelowHelp: actions.top >= help.bottom - 1,
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  await page.screenshot({ path: "docs/m1-14-toolbar-narrow.png" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(250);


  // --- navigation tabs ---
  result.defaultTabSelected = await page.getAttribute("#tab-adjust", "aria-selected");
  await pickTool("tab-transform");
  await page.waitForTimeout(150);
  result.transformPanelVisible = await page.locator("#panel-transform").isVisible();
  result.adjustPanelHidden = await page.locator("#panel-adjust").isHidden();
  await pickTool("tab-adjust");
  result.adjustPanelVisibleAgain = await page.locator("#panel-adjust").isVisible();

  // --- rotate + adjustments ---
  await pickTool("tab-transform");
  await page.click("#rotateSection > summary");
  await page.click("#rotR");
  await page.waitForFunction(() => document.querySelector("#view").width === 400);
  result.canvasAfterRotate = await page.evaluate(() => {
    const v = document.querySelector("#view");
    return { w: v.width, h: v.height };
  });
  await pickTool("tab-adjust");

  const baseChecksum = await checksum();

  await page.evaluate(() => {
    const set = (id, value) => {
      const input = document.querySelector(id);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    set("#adj-exposure", "0.8");
    set("#adj-saturation", "0.5");
  });
  await page.waitForTimeout(700);
  result.statusAfterAdjust = await page.textContent("#status");
  const adjustChecksum = await checksum();
  result.adjustChangedPixels = adjustChecksum !== baseChecksum;

  // --- built-in filter looks ---
  await pickTool("tab-filters");
  await page.waitForTimeout(700);
  result.filterCardCount = await page.locator(".filter-card").count();
  result.filterThumbsRendered = await page.evaluate(() => {
    const c = document.querySelector('.filter-card[data-filter="vivid"] canvas');
    if (!c) return false;
    const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    return data.some((v) => v !== 0);
  });

  await page.click('[data-filter="bright"]');
  await page.waitForTimeout(700);
  result.filterToast = await page.textContent(".toast");
  result.filterOp = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem("photo-editor:project:v1") ?? "{}");
    const ops = p.layers?.[0]?.ops ?? [];
    return ops.filter((op) => op.kind === "filter").map((op) => op.preset);
  });
  result.filterChangedPixels = (await checksum()) !== adjustChecksum;
  result.intensityVisible = await page.locator("#filterIntensityWrap").isVisible();

  await page.click('[data-filter="solar"]');
  await page.waitForTimeout(700);
  result.filterSwapKeepsOne = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem("photo-editor:project:v1") ?? "{}");
    const ops = (p.layers?.[0]?.ops ?? []).filter((op) => op.kind === "filter");
    return ops.length === 1 && ops[0].preset === "solar";
  });
  result.solarSelected = await page.locator('.filter-card[data-filter="solar"]').evaluate((el) =>
    el.classList.contains("selected"),
  );
  await page.screenshot({ path: "docs/m1-11-filters.png" });

  // --- rapid look changes replace the toast instead of stacking it ---
  for (const id of ["vivid", "golden", "cool", "mono"]) {
    await page.click(`[data-filter="${id}"]`);
  }
  await page.waitForTimeout(300);
  result.lookToastsAfterRapidChange = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".toast"))
      .map((t) => t.textContent ?? "")
      .filter((text) => text.startsWith("Look")),
  );

  // --- the image is centred and the status line sits under it ---
  result.layout = await page.evaluate(() => {
    const wrap = document.querySelector(".stage-wrap").getBoundingClientRect();
    const stage = document.querySelector("#stage").getBoundingClientRect();
    const status = document.querySelector(".status").getBoundingClientRect();
    return {
      imageCentredPx: Math.round(Math.abs(stage.left - wrap.left - (wrap.right - stage.right)) / 2),
      statusBelowImage: status.top >= stage.bottom - 1,
      statusCentreOffsetPx: Math.round(
        Math.abs((status.left + status.right) / 2 - (stage.left + stage.right) / 2),
      ),
    };
  });

  // intensity 0 is a no-op (back to the adjusted image)
  await page.evaluate(() => {
    const el = document.querySelector("#filterIntensity");
    el.value = "0";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForTimeout(700);
  result.intensityZeroRestores = (await checksum()) === adjustChecksum;

  // Original removes the look entirely
  await page.click('[data-filter="original"]');
  await page.waitForTimeout(700);
  result.originalRemoved = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem("photo-editor:project:v1") ?? "{}");
    return !(p.layers?.[0]?.ops ?? []).some((op) => op.kind === "filter");
  });
  result.originalRestoresPixels = (await checksum()) === adjustChecksum;

  await pickTool("tab-adjust");

  // --- reset asks first and lists the consequences ---
  await page.click("#projectMenu > summary");
  await page.click("#reset");
  await page.waitForFunction(() => document.querySelector("#confirm").open);
  result.resetDialogText = await page.textContent("#confirmBody");
  await page.screenshot({ path: "docs/m1-07-reset-confirm.png" });
  await page.click("#confirmCancel");
  await page.waitForTimeout(200);
  result.resetCancelledKeepsEdits = (await page.textContent("#status")).includes("2 edits");

  // --- wobble ---
  await pickTool("tab-effects");
  await page.click("#wobbleSection > summary");
  await page.evaluate(() => {
    const set = (id, value) => {
      const input = document.querySelector(id);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    set("#wob-amplitude", "0.05");
    set("#wob-frequency", "5");
  });
  await page.waitForTimeout(900);
  const wobbleChecksum = await checksum();
  result.wobbleChangedPixels = wobbleChecksum !== adjustChecksum;
  result.wobbleOpInProject = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem("photo-editor:project:v1") ?? "{}");
    return (p.layers?.[0]?.ops ?? []).some((op) => op.kind === "wobble");
  });
  await page.screenshot({ path: "docs/m1-04-wobble.png" });

  await page.click("#wobbleReset");
  await page.waitForFunction(() => document.querySelector("#confirm").open);
  result.wobbleDialogText = await page.textContent("#confirmBody");
  await page.click("#confirmOk");
  await page.waitForTimeout(700);
  result.wobbleRemovedRestoresPixels = (await checksum()) === adjustChecksum;
  result.wobbleOpAfterReset = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem("photo-editor:project:v1") ?? "{}");
    return (p.layers?.[0]?.ops ?? []).some((op) => op.kind === "wobble");
  });

  // --- crop locked to 16:9, no dragging needed ---
  await pickTool("tab-transform");
  await page.click("#cropToggle");
  await page.evaluate(() => {
    const select = document.querySelector("#cropRatio");
    select.value = "16:9";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(() => {
    const btn = document.querySelector("#cropApply");
    return btn && !btn.disabled;
  }, null, { timeout: 5000 });
  await page.screenshot({ path: "docs/m1-05-crop-16-9.png" });
  await page.click("#cropApply");
  await page.waitForTimeout(800);
  result.canvasAfterRatioCrop = await page.evaluate(() => {
    const v = document.querySelector("#view");
    return { w: v.width, h: v.height };
  });
  result.ratioAfterCrop =
    Math.round((result.canvasAfterRatioCrop.w / result.canvasAfterRatioCrop.h) * 1000) / 1000;
  await page.screenshot({ path: "docs/m1-03-cropped.png" });

  // --- undo / redo ---
  result.statusBeforeUndo = await page.textContent("#status");
  await page.click("#undo");
  await page.waitForTimeout(500);
  result.statusAfterUndo = await page.textContent("#status");
  await page.click("#redo");
  await page.waitForTimeout(500);
  result.statusAfterRedo = await page.textContent("#status");

  // --- autosave survives a reload ---
  const savedDims = await page.evaluate(() => {
    const v = document.querySelector("#view");
    return { w: v.width, h: v.height };
  });
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(900);
  result.restoredCanvas = await page.evaluate(() => {
    const v = document.querySelector("#view");
    return { w: v.width, h: v.height };
  });
  result.restoreMatches = result.restoredCanvas.w === savedDims.w && result.restoredCanvas.h === savedDims.h;

  // --- keyboard shortcut help ---
  await page.keyboard.press("Shift+Slash");
  await page.waitForTimeout(250);
  result.shortcutsOpen = await dialogOpen("#shortcuts");
  await page.screenshot({ path: "docs/m1-08-shortcuts.png" });
  await page.click("#shortcutsClose");
  await page.waitForTimeout(200);
  result.shortcutsClosed = !(await dialogOpen("#shortcuts"));

  // --- remove image now asks first ---
  result.removeButtonVisible = await page.locator("#removeImage").isVisible();
  await page.screenshot({ path: "docs/m1-06-remove-button.png" });
  await page.click("#removeImage");
  await page.waitForFunction(() => document.querySelector("#confirm").open);
  result.removeDialogText = await page.textContent("#confirmBody");
  await page.screenshot({ path: "docs/m1-09-remove-confirm.png" });
  await page.click("#confirmCancel");
  await page.waitForTimeout(250);
  result.cancelKeptImage = await page.evaluate(() => document.querySelector("#view").width > 1);
  result.cancelKeptProject = (await page.textContent("#status")).includes("sample");

  await page.click("#removeImage");
  await page.waitForFunction(() => document.querySelector("#confirm").open);
  await page.click("#confirmOk");
  await page.waitForTimeout(350);
  result.emptyAfterRemove = await page.locator("#empty").isVisible();
  result.statusAfterRemove = await page.textContent("#status");
  result.removeButtonHiddenAfterRemove = await page.locator("#removeImage").isHidden();
  result.autosaveAfterRemove = await page.evaluate(() =>
    localStorage.getItem("photo-editor:project:v1"),
  );
  result.undoDisabledAfterRemove = await page.locator("#undo").isDisabled();
  result.adjustSliderDisabledAfterRemove = await page.locator("#adj-exposure").isDisabled();
  result.saveDisabledAfterRemove = await page.locator("#save").isDisabled();
  result.removeToast = await page.textContent(".toast");
} finally {
  result.errors = errors;
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
