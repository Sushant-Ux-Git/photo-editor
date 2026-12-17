import { chromium } from "playwright-core";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const URL = "http://localhost:5173/";
const KEY = "photo-editor:project:v1";

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: "dark" });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

await page.goto(URL, { waitUntil: "load" });
await page.locator("#emptyImport").waitFor();

// Every tool is visible in the tray, so selecting one is a single click.
const pickTool = async (id) => {
  await page.locator(`${id}`).click();
  await page.waitForTimeout(120);
};

// A busy test image so warping is obvious.
await page.evaluate(async () => {
  const c = document.createElement("canvas");
  c.width = 720;
  c.height = 480;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 720, 480);
  g.addColorStop(0, "#ff8a3d");
  g.addColorStop(0.5, "#7a4dff");
  g.addColorStop(1, "#00c2a8");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 720, 480);

  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= 720; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 480);
    ctx.stroke();
  }
  for (let y = 0; y <= 480; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(720, y);
    ctx.stroke();
  }

  ctx.fillStyle = "rgba(255,255,255,0.9)";
  for (let i = 0; i < 6; i += 1) {
    ctx.beginPath();
    ctx.arc(120 + i * 96, 240, 34, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "#10131a";
  ctx.font = "bold 64px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("DISTORT", 360, 110);
  ctx.font = "bold 32px system-ui, sans-serif";
  ctx.fillText("swirl · bulge · ripple", 360, 400);

  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const dt = new DataTransfer();
  dt.items.add(new File([blob], "distort-sample.png", { type: "image/png" }));
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
});
await page.waitForFunction(() => document.querySelector("#status").textContent.includes("distort-sample"));
await page.waitForTimeout(400);

const signature = () =>
  page.evaluate(() => {
    const c = document.querySelector("#view");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i += 101) h = Math.imul(h ^ d[i], 16777619) >>> 0;
    return h;
  });

const state = () =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    const project = raw ? JSON.parse(raw) : null;
    const layer = project?.layers?.[0];
    const op = layer?.ops?.find((o) => o.kind === "distortion") ?? null;
    const freq = document.querySelector("#dist-frequency");
    const freqWrap = freq?.closest(".slider");
    const place = document.querySelector("#distortPlace");
    return {
      op,
      edits: layer?.ops?.length ?? 0,
      status: document.querySelector("#status").textContent,
      frequencyVisible: freqWrap ? !freqWrap.hidden : false,
      frequencyDisplay: freqWrap ? getComputedStyle(freqWrap).display : null,
      overlayDisplay: getComputedStyle(document.querySelector("#overlay")).display,
      placing: document.querySelector("#stage").classList.contains("placing"),
      guides: document.querySelector("#stage").classList.contains("guides"),
      placePressed: place?.getAttribute("aria-pressed"),
      radius: document.querySelector("#dist-radius")?.value,
      strength: document.querySelector("#dist-strength")?.value,
      falloff: document.querySelector("#dist-falloff")?.value,
    };
  }, KEY);

const setRange = async (id, value) => {
  await page.locator(id).evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await page.waitForTimeout(160);
};

const before = await signature();

await pickTool("#tab-effects");
await page.waitForTimeout(150);
const defaultTab = await page.evaluate(() => ({
  effectsVisible: !document.querySelector("#panel-effects").hidden,
  wobbleSliders: document.querySelectorAll("#wobble .slider").length,
  distortSliders: [...document.querySelectorAll("#distort .slider")].map((el) => ({
    id: el.querySelector("input")?.id,
    hidden: el.hidden,
  })),
  classify: document.querySelector("#distortKind").value,
}));

// Ripple
await page.locator("#distortKind").selectOption("ripple");
await setRange("#dist-radius", 46);
await setRange("#dist-strength", 70);
await setRange("#dist-frequency", 6);
await setRange("#dist-falloff", 60);
const rippleSig = await signature();
const rippleState = await state();
await page.screenshot({ path: "docs/m2-20-distortion-ripple.png" });

// Place the centre by clicking on the photo.
await page.locator("#distortPlace").click();
await page.waitForTimeout(120);
const armed = await state();
const box = await page.locator("#overlay").boundingBox();
await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.68);
await page.waitForTimeout(350);
const placed = await state();
await page.screenshot({ path: "docs/m2-21-distortion-placed.png" });

// Swirl
await page.locator("#distortKind").selectOption("swirl");
await setRange("#dist-strength", 82);
await setRange("#dist-radius", 38);
const swirlSig = await signature();
const swirlState = await state();
await page.screenshot({ path: "docs/m2-22-distortion-swirl.png" });

// Bulge, then negative pinch.
await page.locator("#distortKind").selectOption("bulge");
await setRange("#dist-strength", 75);
await setRange("#dist-radius", 42);
const bulgeSig = await signature();
await page.screenshot({ path: "docs/m2-23-distortion-bulge.png" });

await setRange("#dist-strength", -70);
const pinchSig = await signature();

// Light theme view of the same panel: drag the theme slider to the sun side.
const currentlyLight = await page.evaluate(
  () => document.documentElement.dataset.theme === "light",
);
if (!currentlyLight) {
  const box = await page.locator("#themeToggle").boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 34, cy, { steps: 6 });
  await page.mouse.up();
}
await page.waitForTimeout(500);
await page.screenshot({ path: "docs/m2-24-distortion-light.png" });

const result = {
  defaultTab,
  before,
  rippleSig,
  rippleState,
  armed,
  placed,
  swirlSig,
  swirlState,
  bulgeSig,
  pinchSig,
  distinct: new Set([before, rippleSig, swirlSig, bulgeSig, pinchSig]).size,
  errors,
};
console.log(JSON.stringify(result, null, 2));

const pass =
  defaultTab.effectsVisible &&
  defaultTab.wobbleSliders === 2 &&
  defaultTab.distortSliders.length === 4 &&
  rippleSig !== before &&
  swirlSig !== before &&
  bulgeSig !== before &&
  pinchSig !== bulgeSig &&
  placed.op?.params?.cx > 0.2 &&
  placed.op?.params?.cx < 0.4 &&
  placed.op?.params?.cy > 0.55 &&
  placed.op?.params?.cy < 0.8 &&
  armed.placing &&
  !placed.placing &&
  placed.guides &&
  placed.placePressed === "false" &&
  rippleState.frequencyVisible &&
  rippleState.frequencyDisplay === "grid" &&
  !swirlState.frequencyVisible &&
  swirlState.frequencyDisplay === "none" &&
  placed.overlayDisplay === "block" &&
  errors.length === 0;
console.log(pass ? "PASS: local distortion effects work" : "FAIL");
await browser.close();
