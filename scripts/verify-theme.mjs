import { chromium } from "playwright-core";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const URL = "http://localhost:5173/";

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  colorScheme: "light",
});
const page = await context.newPage();

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

const snapshot = () =>
  page.evaluate(() => {
    const root = document.documentElement;
    const bg = getComputedStyle(document.body).backgroundColor;
    const panel = getComputedStyle(document.querySelector(".panel")).backgroundColor;
    const toolbar = getComputedStyle(document.querySelector(".toolbar")).backgroundColor;
    return {
      choice: root.dataset.theme,
      colorScheme: root.style.colorScheme,
      bg,
      panel,
      toolbar,
      stored: localStorage.getItem("photo-editor:theme"),
      mode: document.querySelector("#themeToggle")?.dataset.mode ?? null,
      valueNow: document.querySelector("#themeToggle")?.getAttribute("aria-valuenow") ?? null,
      valueText: document.querySelector("#themeToggle")?.getAttribute("aria-valuetext") ?? "",
      toggleLabel: document.querySelector("#themeToggle")?.getAttribute("aria-label") ?? "",
      toggleTitle: document.querySelector("#themeToggle")?.getAttribute("title") ?? "",
      legacySelect: !!document.querySelector("#theme"),
    };
  });

const dragTheme = async (target) => {
  const box = await page.locator("#themeToggle").boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + (target === "light" ? 34 : -34), cy, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(160);
};

const choose = async (value) => {
  const stored = await page.evaluate(() => localStorage.getItem("photo-editor:theme"));
  if (stored === value) return;
  if (value === "system") {
    const box = await page.locator("#themeToggle").boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await dragTheme(value);
  }
  await page.waitForTimeout(140);
};

// Every tool is visible in the tray, so selecting one is a single click.
const pickTool = async (id) => {
  await page.click(`#${id}`);
  await page.waitForTimeout(120);
};

const results = {};
try {
  await page.goto(URL, { waitUntil: "load" });
  await page.locator("#emptyImport").waitFor({ state: "visible" });

  results.initialSystemLight = await snapshot();
  await page.screenshot({ path: "docs/m2-theme-light.png" });

  await choose("dark");
  results.dark = await snapshot();

  await page.reload({ waitUntil: "load" });
  await page.locator("#emptyImport").waitFor({ state: "visible" });
  results.darkAfterReload = await snapshot();
  await page.screenshot({ path: "docs/m2-theme-dark.png" });

  await choose("light");
  results.light = await snapshot();

  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(150);
  results.explicitLightIgnoresDarkOs = await snapshot();

  // "system" still works for users who had it stored, and the toggle reflects
  // the resolved theme; a click from system pins the opposite explicit choice.
  await page.evaluate(() => localStorage.setItem("photo-editor:theme", "system"));
  await page.reload({ waitUntil: "load" });
  await page.locator("#emptyImport").waitFor({ state: "visible" });
  results.systemOnDarkOs = await snapshot();

  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForTimeout(150);
  results.systemTracksOsLive = await snapshot();
  await page.screenshot({ path: "docs/m2-theme-system.png" });

  results.toggleA11y = await page.evaluate(() => {
    const el = document.querySelector("#themeToggle");
    return {
      tag: el?.tagName,
      role: el?.getAttribute("role"),
      mode: el?.dataset.mode,
      valueNow: el?.getAttribute("aria-valuenow"),
      valueText: el?.getAttribute("aria-valuetext"),
      hasSelect: !!document.querySelector("#theme"),
    };
  });

  // Dragging picks an explicit theme; a plain tap springs back to system.
  await dragTheme("light");
  results.dragToLight = await snapshot();
  const box = await page.locator("#themeToggle").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(160);
  results.tapResetsToSystem = await snapshot();
  results.themeToast = await page.locator(".toast").last().textContent();
  results.helpTopRight = await page.evaluate(() => {
    const bar = document.querySelector(".toolbar").getBoundingClientRect();
    const help = document.querySelector("#shortcutsBtn").getBoundingClientRect();
    return Math.round(bar.right - help.right) <= 16;
  });

  // --- light theme with a photo, including the tab panels and dialogs ---
  await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 400;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 640, 400);
    g.addColorStop(0, "#ffb347");
    g.addColorStop(0.5, "#ff6a88");
    g.addColorStop(1, "#2a6cff");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 640, 400);
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.fillRect(150, 120, 340, 160);
    ctx.fillStyle = "#1a1d23";
    ctx.font = "bold 40px sans-serif";
    ctx.fillText("THEME TEST", 190, 215);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "theme.png", { type: "image/png" }));
    window.dispatchEvent(
      new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }),
    );
    window.dispatchEvent(
      new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }),
    );
  });
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("theme"));
  await page.waitForTimeout(500);

  await pickTool("tab-filters");
  await page.waitForTimeout(300);
  results.filterCards = await page.locator(".filter-card").count();
  results.thumbInk = await page.evaluate(() => {
    const canvas = document.querySelector(".filter-card canvas");
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let coloured = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - data[i + 1]) > 12 || Math.abs(data[i + 1] - data[i + 2]) > 12) {
        coloured += 1;
      }
    }
    return coloured;
  });
  await page.screenshot({ path: "docs/m2-theme-light-looks.png" });

  await pickTool("tab-colour");
  await page.waitForTimeout(200);
  await page.screenshot({ path: "docs/m2-theme-light-colour.png" });

  await page.click("#export");
  await page.waitForTimeout(150);
  results.exportDialogOpen = await page.evaluate(() => document.querySelector("#exportDialog").open);
  await page.screenshot({ path: "docs/m2-theme-light-export.png" });
  await page.keyboard.press("Escape");

  // Every tool stays visible in an inline tray that scrolls with the panel.
  results.toolList = await page.evaluate(() => {
    const menu = document.querySelector("#tabs");
    const options = [...menu.querySelectorAll('[role="tab"]')];
    return {
      label: menu.querySelector(".tool-eyebrow")?.textContent?.trim() ?? "",
      options: options.length,
      allVisible: options.every((option) => !!option.offsetHeight),
      columns: new Set(options.map((option) => Math.round(option.getBoundingClientRect().left))).size,
    };
  });
  await page.screenshot({ path: "docs/m2-theme-light-tools.png" });

  await page.setViewportSize({ width: 620, height: 900 });
  await page.waitForTimeout(200);
  results.narrow = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    themeToggle: document.querySelector("#themeToggle").getBoundingClientRect().toJSON(),
    help: document.querySelector("#shortcutsBtn").getBoundingClientRect().toJSON(),
    toolTray: document.querySelector("#tabs").getBoundingClientRect().toJSON(),
  }));
  await page.screenshot({ path: "docs/m2-theme-light-narrow.png" });

  results.errors = errors;
} finally {
  await browser.close();
}

console.log(JSON.stringify(results, null, 2));
