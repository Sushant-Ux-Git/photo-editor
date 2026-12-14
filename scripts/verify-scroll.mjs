import { chromium } from "playwright-core";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const URL = "http://localhost:5173/";

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });

async function run(width, height, screenshot) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  await page.goto(URL, { waitUntil: "load" });
  await page.locator("#emptyImport").waitFor();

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
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "scroll.png", { type: "image/png" }));
    window.dispatchEvent(
      new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }),
    );
  });
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("scroll"));
  await page.waitForTimeout(300);

  const stage = () =>
    page.evaluate(() => {
      const panel = document.querySelector(".panel");
      return {
        pageScroll: window.scrollY,
        pageCanScroll: document.documentElement.scrollHeight > window.innerHeight,
        stageTop: Math.round(document.querySelector("#stage").getBoundingClientRect().top),
        viewTop: Math.round(document.querySelector("#view").getBoundingClientRect().top),
        panelScroll: panel.scrollTop,
        panelScrollable: panel.scrollHeight - panel.clientHeight,
      };
    });

  const before = await stage();

  const box = await page.locator(".panel").boundingBox();
  // Stay near the top of the panel so a transient toast at the bottom never
  // sits under the pointer and swallows the wheel event.
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(80, box.height / 2));
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(200);
  const afterWheel = await stage();

  await page.mouse.wheel(0, 5000);
  await page.waitForTimeout(200);
  const afterEnd = await stage();

  // Scrolling must never reach the page or move the image. On a tall enough
  // viewport the grouped panel can fit completely, which is also correct.
  const scrollable = before.panelScrollable > 0;
  const pass =
    !before.pageCanScroll &&
    afterWheel.pageScroll === 0 &&
    afterEnd.pageScroll === 0 &&
    afterWheel.stageTop === before.stageTop &&
    afterEnd.stageTop === before.stageTop &&
    (!scrollable || afterEnd.panelScroll === before.panelScrollable);

  await page.screenshot({ path: screenshot });

  const result = {
    viewport: `${width}x${height}`,
    pass,
    panelFitsWithoutScroll: !scrollable,
    pageCanScroll: before.pageCanScroll,
    panelScrollable: before.panelScrollable,
    stageTopBefore: before.stageTop,
    stageTopAfterPanelScroll: afterEnd.stageTop,
    pageScrollAfterPanelScroll: afterEnd.pageScroll,
    panelScrollAtEnd: afterEnd.panelScroll,
    errors,
  };

  await page.close();
  return result;
}

const results = [
  await run(1280, 800, "docs/m2-17-fixed-stage-desktop.png"),
  await run(620, 900, "docs/m2-18-fixed-stage-mobile.png"),
  await run(360, 640, "docs/m2-19-fixed-stage-phone.png"),
];

console.log(JSON.stringify(results, null, 2));
console.log(results.every((r) => r.pass) ? "PASS: only the tools panel scrolls" : "FAIL");

await browser.close();
