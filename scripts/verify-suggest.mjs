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

const cards = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("#suggestList .suggest-card")].map((button) => ({
      id: button.dataset.id,
      label: button.querySelector("strong")?.textContent ?? "",
      detail: button.querySelector("small")?.textContent ?? "",
      primary: button.classList.contains("primary"),
      disabled: button.disabled,
    })),
  );

const dropCanvas = (name, kind) =>
  page.evaluate(
    async ({ name, kind }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 420;
      const ctx = canvas.getContext("2d");
      if (kind === "darkFlat") {
        const gradient = ctx.createLinearGradient(0, 0, 640, 420);
        gradient.addColorStop(0, "#343434");
        gradient.addColorStop(1, "#5c5c5c");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 640, 420);
      } else {
        ctx.fillStyle = "#808080";
        ctx.fillRect(0, 0, 640, 420);
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, 130, 420);
        ctx.fillStyle = "#fff";
        ctx.fillRect(540, 0, 100, 420);
      }
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], name, { type: "image/png" }));
      window.dispatchEvent(
        new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }),
      );
    },
    { name, kind },
  );

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const results = {};
try {
  await page.goto(URL, { waitUntil: "load" });
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");

  results.initial = {
    cards: await page.locator("#suggestList .suggest-card").count(),
    hint: (await page.textContent("#suggestHint"))?.trim() ?? "",
  };
  assert(results.initial.cards === 0, "expected no suggestions before import");
  assert(/Import a photo/.test(results.initial.hint), "missing empty-state hint");

  await dropCanvas("dark-flat.png", "darkFlat");
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("dark-flat"));
  await page.waitForFunction(() => document.querySelectorAll("#suggestList .suggest-card").length > 0);
  await page.waitForTimeout(400);
  results.darkFlat = await cards();
  assert(results.darkFlat.some((card) => card.id === "exposure"), "dark flat photo should suggest exposure");
  assert(results.darkFlat.some((card) => card.id === "contrast"), "flat photo should suggest contrast");
  assert(results.darkFlat.every((card) => card.label && card.detail), "cards need label and detail");
  assert(/Tuned locally/.test((await page.textContent("#suggestHint")) ?? ""), "missing active hint");

  await page.click('.suggest-card[data-id="exposure"]');
  await page.waitForFunction(() => !document.querySelector("#undo").disabled);
  await page.waitForTimeout(450);
  results.afterApply = await page.evaluate(() => ({
    status: document.querySelector("#status")?.textContent ?? "",
    exposure: document.querySelector("#adj-exposure")?.value ?? "",
    note: document.querySelector("#adjustments details .adjust-group-note")?.textContent ?? "",
    cards: [...document.querySelectorAll("#suggestList .suggest-card")].map((b) => b.dataset.id),
    undoDisabled: document.querySelector("#undo")?.disabled,
    fill: document.querySelector("#adj-exposure")?.style.getPropertyValue("--fill") ?? "",
  }));
  assert(results.afterApply.status.includes("1 edit"), "suggestion should add one edit");
  assert(Number(results.afterApply.exposure) > 0, "exposure slider should reflect the suggestion");
  assert(results.afterApply.note === "1 changed", "Light group should report one changed value");
  assert(results.afterApply.undoDisabled === false, "suggestion should be undoable");
  assert(results.afterApply.fill !== "", "slider fill should update");

  await page.click("#undo");
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("0 edits"));
  await page.waitForTimeout(450);
  results.afterUndo = await page.evaluate(() => ({
    status: document.querySelector("#status")?.textContent ?? "",
    exposure: document.querySelector("#adj-exposure")?.value ?? "",
    redoDisabled: document.querySelector("#redo")?.disabled,
    cards: [...document.querySelectorAll("#suggestList .suggest-card")].map((b) => b.dataset.id),
  }));
  assert(results.afterUndo.redoDisabled === false, "undo should allow redo");
  assert(results.afterUndo.exposure === "0", "undo should reset exposure");
  assert(results.afterUndo.cards.includes("exposure"), "suggestions should refresh after undo");

  await dropCanvas("clipped.png", "clipped");
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("clipped"));
  await page.waitForFunction(() => document.querySelector('.suggest-card[data-id="enhance"]'));
  await page.waitForTimeout(450);
  results.clipped = await cards();
  assert(results.clipped[0]?.id === "enhance" && results.clipped[0].primary, "tuned enhance should lead");
  assert(results.clipped.some((card) => card.id === "highlights"), "clipped highlights should be suggested");
  assert(results.clipped.some((card) => card.id === "shadows"), "crushed shadows should be suggested");

  await page.click('.suggest-card[data-id="enhance"]');
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("1 edit"), null, {
    timeout: 20000,
  });
  await page.waitForTimeout(500);
  results.afterEnhance = await page.evaluate(() => ({
    status: document.querySelector("#status")?.textContent ?? "",
    cards: [...document.querySelectorAll("#suggestList .suggest-card")].map((b) => b.dataset.id),
    enhanceSlider: document.querySelector("#enhanceStrength")?.value ?? "",
    enhanceDisabled: document.querySelector("#enhanceApply")?.disabled,
    undoDisabled: document.querySelector("#undo")?.disabled,
  }));
  assert(results.afterEnhance.status.includes("1 edit"), "smart enhance should add one edit");
  assert(Number(results.afterEnhance.enhanceSlider) >= 50, "tuned enhance should sync its strength");
  assert(results.afterEnhance.enhanceDisabled === false, "enhance controls should re-enable");
  assert(results.afterEnhance.undoDisabled === false, "smart enhance should be undoable");

  results.errors = errors;
  assert(errors.length === 0, `page errors: ${errors.join("; ")}`);
  console.log(JSON.stringify(results, null, 2));
  console.log("PASS: smart suggestions update, apply as undoable edits and run tuned enhance");
} finally {
  await browser.close();
}
