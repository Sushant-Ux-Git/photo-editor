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

const groupState = () =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll("#adjustments details")).map((details) => ({
      title: details.querySelector("summary > span")?.textContent ?? "",
      open: details.open,
    })),
  );

// Every tool is visible in the tray, so selecting one is a single click.
const pickTool = async (id) => {
  await page.click(id);
  await page.waitForTimeout(140);
};

const results = {};
try {
  await page.goto(URL, { waitUntil: "load" });
  await page.locator("#emptyImport").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");

  // A sample image makes the screenshots represent the real workspace.
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 420;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 640, 420);
    gradient.addColorStop(0, "#203a63");
    gradient.addColorStop(0.5, "#7d4a2b");
    gradient.addColorStop(1, "#2d6b56");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 640, 420);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = "bold 46px sans-serif";
    ctx.fillText("ORGANISED TOOLS", 94, 215);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "organised.png", { type: "image/png" }));
    window.dispatchEvent(
      new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }),
    );
  });
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("organised"));
  await page.waitForTimeout(900);

  results.initial = await page.evaluate(() => {
    const save = document.querySelector("#save");
    const reset = document.querySelector("#reset");
    const menu = document.querySelector("#projectMenu");
    const tools = document.querySelector("#tabs");
    return {
      saveVisible: !!save && !!(save.offsetWidth || save.offsetHeight),
      resetVisible: !!reset && !!(reset.offsetWidth || reset.offsetHeight),
      menuOpen: menu?.open ?? null,
      toolTrayLabel: tools?.querySelector(".tool-eyebrow")?.textContent?.trim() ?? "",
      toolbarRows: new Set(
        [...document.querySelectorAll(".toolbar .brand, .toolbar-actions > *, .toolbar-top-right")].map(
          (element) => {
            const rect = element.getBoundingClientRect();
            return Math.round(rect.top + rect.height / 2);
          },
        ),
      ).size,
      visibleToolButtons: [...document.querySelectorAll('#tabs [role="tab"]')].filter(
        (tab) => !!tab.offsetHeight,
      ).length,
      adjustGroups: document.querySelectorAll("#adjustments details").length,
      adjustOpen: document.querySelectorAll("#adjustments details[open]").length,
    };
  });
  await page.screenshot({ path: "docs/m4-01-organised-workspace.png" });

  // All six tools are already in the tray; selecting one takes a single click.
  results.toolPicker = await page.evaluate(() => {
    const options = [...document.querySelectorAll('#tabs [role="tab"]')];
    return {
      options: options.length,
      allVisible: options.every((option) => !!option.offsetHeight),
      columns: new Set(options.map((option) => Math.round(option.getBoundingClientRect().left)))
        .size,
      selected: document.querySelector('#tabs [role="tab"][aria-selected="true"]')?.id ?? "",
    };
  });
  await page.screenshot({ path: "docs/m4-07-tool-picker.png" });
  await pickTool("#tab-colour");
  results.toolSwitch = await page.evaluate(() => ({
    colourSelected: document.querySelector("#tab-colour").getAttribute("aria-selected"),
    colourPanelVisible: !document.querySelector("#panel-colour").hidden,
    adjustPanelHidden: document.querySelector("#panel-adjust").hidden,
  }));
  await pickTool("#tab-adjust");

  // Secondary project actions stay behind one button.
  await page.click("#projectMenu > summary");
  await page.waitForTimeout(120);
  results.menuOpen = await page.evaluate(() => ({
    open: document.querySelector("#projectMenu").open,
    saveVisible: !!document.querySelector("#save").offsetHeight,
    resetVisible: !!document.querySelector("#reset").offsetHeight,
  }));
  await page.screenshot({ path: "docs/m4-02-project-menu.png" });
  await page.mouse.click(24, 300);
  await page.waitForTimeout(120);
  results.menuClosedAfterOutsideClick = await page.evaluate(
    () => !document.querySelector("#projectMenu").open,
  );

  // Adjustment groups: one visible group at a time.
  const colourGroup = page.locator("#adjustments details", { hasText: "Colour" }).first();
  await colourGroup.locator("summary").click();
  await page.waitForTimeout(160);
  results.adjustGroupsAfterColourClick = await groupState();
  results.saturationVisible = await page.locator("#adj-saturation").isVisible();
  await page.screenshot({ path: "docs/m4-03-adjust-groups.png" });

  // Effects groups are collapsed except the active spot tool.
  await pickTool("#tab-effects");
  await page.waitForTimeout(160);
  results.effectsInitial = await page.evaluate(() => ({
    distortion: document.querySelector("#distortionSection").open,
    wobble: document.querySelector("#wobbleSection").open,
    enhance: document.querySelector("#enhanceSection").open,
    models: document.querySelector("#modelsSection").open,
  }));
  await page.click("#wobbleSection > summary");
  await page.waitForTimeout(160);
  results.effectsAfterWobble = await page.evaluate(() => ({
    distortion: document.querySelector("#distortionSection").open,
    wobble: document.querySelector("#wobbleSection").open,
    wobbleSliderVisible: !!document.querySelector("#wob-amplitude")?.offsetHeight,
  }));
  await page.screenshot({ path: "docs/m4-04-effects-groups.png" });

  // On phones the primary actions sit in a fixed, thumb-reachable bottom bar.
  await page.setViewportSize({ width: 360, height: 640 });
  await page.waitForTimeout(300);
  await page.locator(".panel").evaluate((element) => {
    document.activeElement?.blur();
    element.scrollTop = 0;
  });
  await page.waitForTimeout(160);
  await page.screenshot({ path: "docs/m4-05-mobile-actions.png" });
  results.mobile = await page.evaluate(() => {
    const actions = document.querySelector(".toolbar-actions").getBoundingClientRect();
    const panel = document.querySelector(".panel");
    const tray = document.querySelector("#tabs").getBoundingClientRect();
    const trayBeforeTop = tray.top;
    panel.scrollTop = 260;
    const scrolledTray = document.querySelector("#tabs").getBoundingClientRect();
    return {
      actionsBottom: Math.round(actions.bottom),
      viewportBottom: window.innerHeight,
      actionsAtBottom: Math.abs(actions.bottom - window.innerHeight) < 3,
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      historyLabelHidden: getComputedStyle(document.querySelector(".history-actions .btn-label")).display === "none",
      panelScrollable: panel.scrollHeight > panel.clientHeight,
      panelScrollTop: panel.scrollTop,
      trayScrollsWithPanel: scrolledTray.top < trayBeforeTop - 100,
      trayBeforeTop: Math.round(trayBeforeTop),
      trayAfterTop: Math.round(scrolledTray.top),
    };
  });

  await page.click("#projectMenu > summary");
  await page.waitForTimeout(120);
  results.mobileMenu = await page.evaluate(() => {
    const panel = document.querySelector("#projectMenu .menu-panel").getBoundingClientRect();
    const actions = document.querySelector(".toolbar-actions").getBoundingClientRect();
    return {
      open: document.querySelector("#projectMenu").open,
      opensAboveBar: panel.bottom <= actions.top + 1,
      saveVisible: !!document.querySelector("#save").offsetHeight,
    };
  });
  await page.screenshot({ path: "docs/m4-06-mobile-menu.png" });

  results.errors = errors;

  const pass =
    !results.initial.saveVisible &&
    !results.initial.resetVisible &&
    results.initial.toolTrayLabel === "Editing tools" &&
    results.initial.visibleToolButtons === 6 &&
    results.initial.toolbarRows === 1 &&
    results.initial.adjustGroups === 4 &&
    results.initial.adjustOpen === 1 &&
    results.toolPicker.options === 6 &&
    results.toolPicker.allVisible &&
    results.toolPicker.columns === 3 &&
    results.toolPicker.selected === "tab-adjust" &&
    results.toolSwitch.colourSelected === "true" &&
    results.toolSwitch.colourPanelVisible &&
    results.toolSwitch.adjustPanelHidden &&
    results.menuOpen.open &&
    results.menuOpen.saveVisible &&
    results.menuOpen.resetVisible &&
    results.menuClosedAfterOutsideClick &&
    results.adjustGroupsAfterColourClick.filter((group) => group.open).length === 1 &&
    results.adjustGroupsAfterColourClick.find((group) => group.title === "Colour")?.open &&
    results.saturationVisible &&
    results.effectsInitial.distortion &&
    !results.effectsInitial.wobble &&
    !results.effectsInitial.enhance &&
    !results.effectsInitial.models &&
    !results.effectsAfterWobble.distortion &&
    results.effectsAfterWobble.wobble &&
    results.effectsAfterWobble.wobbleSliderVisible &&
    results.mobile.actionsAtBottom &&
    results.mobile.noHorizontalOverflow &&
    results.mobile.historyLabelHidden &&
    results.mobile.panelScrollable &&
    results.mobile.trayScrollsWithPanel &&
    results.mobileMenu.open &&
    results.mobileMenu.opensAboveBar &&
    results.mobileMenu.saveVisible &&
    errors.length === 0;

  console.log(JSON.stringify(results, null, 2));
  console.log(pass ? "PASS: organised toolbar, menus and grouped tools" : "FAIL");
  process.exitCode = pass ? 0 : 1;
} finally {
  await browser.close();
}
