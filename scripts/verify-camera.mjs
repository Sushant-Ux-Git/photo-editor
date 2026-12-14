import { chromium } from "playwright-core";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const BASE = process.env.APP_URL || "http://127.0.0.1:5173/";

const browser = await chromium.launch({
  executablePath: BRAVE,
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  colorScheme: "dark",
  permissions: ["camera"],
});
const page = await context.newPage();

const errors = [];
function watch(target, label) {
  target.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  target.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/WebSocket|ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR/i.test(text)) return;
    if (/@vite\/client|Vite server/i.test(text)) return;
    errors.push(`${label} console: ${text}`);
  });
}
watch(page, "main");

const results = {};

async function waitForApp() {
  await page.waitForFunction(
    () => document.documentElement.dataset.appReady === "true",
    { timeout: 20000 },
  );
}

async function cameraState() {
  return page.evaluate(() => {
    const stage = document.querySelector("#cameraStage");
    const dialog = document.querySelector("#cameraDialog");
    const meta = document.querySelector("#cameraMeta");
    return {
      open: dialog.open,
      state: stage.dataset.state,
      message: document.querySelector("#cameraMessage").hidden
        ? ""
        : document.querySelector("#cameraMessage").textContent,
      meta: meta.textContent,
      captureDisabled: document.querySelector("#cameraCapture").disabled,
      fileVisible: !!document.querySelector("#cameraUseFile").offsetHeight,
    };
  });
}

async function openCamera() {
  await page.click("#cameraScan");
  await page.waitForFunction(() => document.querySelector("#cameraDialog").open);
  await page.waitForFunction(
    () => {
      const state = document.querySelector("#cameraStage").dataset.state;
      return state === "live" || state === "error";
    },
    { timeout: 20000 },
  );
  return cameraState();
}

async function documentPhoto() {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");
    const desk = ctx.createLinearGradient(0, 0, 960, 720);
    desk.addColorStop(0, "#3f3630");
    desk.addColorStop(0.5, "#5b4a3d");
    desk.addColorStop(1, "#2b2521");
    ctx.fillStyle = desk;
    ctx.fillRect(0, 0, 960, 720);

    // A sheet on the desk with just enough perspective to exercise the warp.
    ctx.beginPath();
    ctx.moveTo(150, 92);
    ctx.lineTo(828, 70);
    ctx.lineTo(866, 646);
    ctx.lineTo(112, 626);
    ctx.closePath();
    ctx.fillStyle = "#f6f3e9";
    ctx.shadowColor = "rgba(0,0,0,0.4)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    ctx.fill();
    ctx.shadowColor = "transparent";

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(150, 92);
    ctx.lineTo(828, 70);
    ctx.lineTo(866, 646);
    ctx.lineTo(112, 626);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = "#22304a";
    ctx.font = "700 44px system-ui, sans-serif";
    ctx.fillText("FIELD NOTES", 188, 184);
    ctx.fillStyle = "#596273";
    ctx.font = "21px system-ui, sans-serif";
    ctx.fillText("Document camera verification fixture", 188, 224);
    ctx.strokeStyle = "#8e97a7";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(188, 252);
    ctx.lineTo(786, 235);
    ctx.stroke();

    for (let row = 0; row < 14; row += 1) {
      const y = 300 + row * 25;
      ctx.fillStyle = "#303947";
      ctx.font = `${row % 4 === 0 ? "600 " : ""}18px system-ui, sans-serif`;
      const width = 430 + ((row * 83) % 190);
      ctx.fillRect(188, y, width, 4);
      if (row % 5 === 2) ctx.fillRect(188, y + 8, width * 0.55, 4);
    }
    ctx.restore();

    return canvas.toDataURL("image/jpeg", 0.94);
  });
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

try {
  await page.goto(BASE, { waitUntil: "load" });
  await waitForApp();

  results.initial = await page.evaluate(() => {
    const button = document.querySelector("#cameraScan");
    const rect = button.getBoundingClientRect();
    const toolbar = document.querySelector(".toolbar-actions").getBoundingClientRect();
    return {
      visible: !!button.offsetHeight,
      hasIcon: !!button.querySelector("svg"),
      label: button.textContent.trim(),
      inToolbar: rect.top < toolbar.bottom + 2 && rect.bottom > toolbar.top - 2,
      scanPageGone: !location.pathname.includes("scan"),
      noScanLink: !document.querySelector('a[href*="scan.html"]'),
    };
  });

  results.camera = await openCamera();
  await page.screenshot({ path: "docs/m8-01-document-camera.png" });

  // Capturing the live (fake camera) stream proves the camera path works.
  if (results.camera.state === "live") {
    await page.click("#cameraCapture");
    await page.waitForFunction(
      () => document.querySelector("#cameraStage").dataset.state === "review",
      { timeout: 30000 },
    );
    results.liveCapture = await page.evaluate(() => {
      const canvas = document.querySelector("#cameraShot");
      return {
        width: canvas.width,
        height: canvas.height,
        meta: document.querySelector("#cameraMeta").textContent,
      };
    });
    await page.click("#cameraRetake");
    await page.waitForFunction(
      () => document.querySelector("#cameraStage").dataset.state === "live",
      { timeout: 20000 },
    );
  }

  // A deterministic photo exercises detection, cropping, enhancement and upscale.
  const fixture = await documentPhoto();
  await page.setInputFiles("#cameraFile", {
    name: "desk-document.jpg",
    mimeType: "image/jpeg",
    buffer: fixture,
  });
  await page.waitForFunction(
    () => document.querySelector("#cameraStage").dataset.state === "review",
    { timeout: 30000 },
  );
  results.review = await page.evaluate(() => {
    const canvas = document.querySelector("#cameraShot");
    const meta = document.querySelector("#cameraMeta").textContent;
    return {
      width: canvas.width,
      height: canvas.height,
      meta,
      detected: meta.includes("Page edges found"),
      upscale: /upscale/.test(meta),
      acceptEnabled: !document.querySelector("#cameraAccept").disabled,
    };
  });
  await page.screenshot({ path: "docs/m8-02-document-scan.png" });

  await page.click("#cameraAccept");
  await page.waitForFunction(() => !document.querySelector("#cameraDialog").open);
  await page.waitForFunction(
    () => document.querySelector("#status").textContent.includes("scanned-document"),
    { timeout: 15000 },
  );
  results.accepted = await page.evaluate(() => {
    const view = document.querySelector("#view");
    return {
      status: document.querySelector("#status").textContent,
      viewWidth: view.width,
      viewHeight: view.height,
      emptyHidden: document.querySelector("#empty").hidden,
      tool:
        document.querySelector('#tabs [role="tab"][aria-selected="true"] .tool-name')
          ?.textContent?.trim() ?? "",
    };
  });

  // Mobile layout keeps the preview and both actions inside the viewport.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE, { waitUntil: "load" });
  await waitForApp();
  await openCamera();
  const dialogBox = await page.locator("#cameraDialog").boundingBox();
  results.mobile = await page.evaluate(() => {
    const dialog = document.querySelector("#cameraDialog");
    const stage = document.querySelector("#cameraStage").getBoundingClientRect();
    const capture = document.querySelector("#cameraCapture");
    const close = document.querySelector("#cameraClose").getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      dialogWidth: dialog.getBoundingClientRect().width,
      stageVisible: stage.width > 0 && stage.height > 0,
      captureVisible: !!capture.offsetHeight,
      closeVisible: close.width > 0,
      buttonLabelHidden: getComputedStyle(
        document.querySelector("#cameraScan .btn-label"),
      ).display === "none",
    };
  });
  results.mobile.dialogLeft = dialogBox.x;
  results.mobile.dialogRight = dialogBox.x + dialogBox.width;
  await page.screenshot({ path: "docs/m8-03-document-camera-mobile.png" });
  await page.click("#cameraClose");

  // The camera chunk ships in the editor bundle, so it reopens offline too.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(BASE, { waitUntil: "load" });
  await waitForApp();
  await page.waitForFunction(
    () => !document.querySelector("#offlineBadge").hidden,
    { timeout: 20000 },
  );
  await context.setOffline(true);
  await page.reload({ waitUntil: "load" });
  await waitForApp();
  results.offline = await openCamera();
  if (results.offline.state === "live" || results.offline.state === "error") {
    await page.setInputFiles("#cameraFile", {
      name: "desk-document-offline.jpg",
      mimeType: "image/jpeg",
      buffer: fixture,
    });
    await page.waitForFunction(
      () => document.querySelector("#cameraStage").dataset.state === "review",
      { timeout: 30000 },
    );
    results.offlineReview = await page.evaluate(() => ({
      dialogOpen: document.querySelector("#cameraDialog").open,
      width: document.querySelector("#cameraShot").width,
      height: document.querySelector("#cameraShot").height,
    }));
  }
  await context.setOffline(false);

  results.errors = errors;
  const pass =
    results.initial.visible &&
    results.initial.hasIcon &&
    results.initial.inToolbar &&
    results.initial.scanPageGone &&
    results.initial.noScanLink &&
    results.camera.open &&
    results.camera.state === "live" &&
    !results.camera.captureDisabled &&
    results.liveCapture?.width > 0 &&
    results.liveCapture?.height > 0 &&
    results.review.detected &&
    results.review.upscale &&
    results.review.width > 1000 &&
    results.review.height > 900 &&
    results.review.acceptEnabled &&
    results.accepted.status.includes("scanned-document") &&
    results.accepted.viewWidth > 800 &&
    results.accepted.viewHeight > 600 &&
    results.accepted.emptyHidden &&
    results.accepted.tool === "Adjust" &&
    results.mobile.overflow === 0 &&
    results.mobile.stageVisible &&
    results.mobile.captureVisible &&
    results.mobile.closeVisible &&
    results.mobile.buttonLabelHidden &&
    results.mobile.dialogLeft >= 0 &&
    results.mobile.dialogRight <= 390 &&
    results.offline.open &&
    (results.offline.state === "live" || results.offline.state === "error") &&
    results.offlineReview?.dialogOpen &&
    results.offlineReview.width > 1000 &&
    results.offlineReview.height > 900 &&
    errors.length === 0;

  console.log(JSON.stringify(results, null, 2));
  console.log(
    pass
      ? "PASS: ribbon camera opens, captures, crops/upscales a document, imports it, fits mobile and works offline"
      : "FAIL",
  );
  process.exitCode = pass ? 0 : 1;
} finally {
  await browser.close();
}
