import { chromium } from "playwright-core";
import { readFile, unlink } from "node:fs/promises";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const URL = process.env.APP_URL || "http://localhost:5173/";

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  acceptDownloads: true,
  colorScheme: "dark",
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

async function waitForApp(target) {
  await target.waitForFunction(
    () => document.documentElement.dataset.appReady === "true",
    { timeout: 20000 },
  );
}

async function importSample(target) {
  await target.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 600;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 900, 600);
    gradient.addColorStop(0, "#f97316");
    gradient.addColorStop(0.55, "#7c3aed");
    gradient.addColorStop(1, "#0e7490");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 900, 600);

    ctx.fillStyle = "rgba(255,255,255,0.2)";
    for (let i = 0; i < 7; i += 1) {
      ctx.beginPath();
      ctx.arc(150 + i * 110, 150 + (i % 3) * 70, 48, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(8,12,20,0.9)";
    ctx.fillRect(90, 410, 720, 110);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 62px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("COMPARE TEST", 450, 485);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.94));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "compare-sample.jpg", { type: "image/jpeg" }));
    window.dispatchEvent(
      new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }),
    );
  });
  await target.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("compare-sample"),
  );
  await target.waitForTimeout(500);
}

async function setSlider(target, selector, value) {
  await target.evaluate(
    ({ selector, value }) => {
      const input = document.querySelector(selector);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { selector, value },
  );
}

async function openCompare(target) {
  if (!(await target.locator("#compareOpen").isVisible())) {
    await target.click("#projectMenu > summary");
    await target.waitForTimeout(120);
  }
  await target.click("#compareOpen");
  await target.waitForFunction(() => document.querySelector("#compareDialog").open);
  await target.waitForFunction(
    () => document.querySelector("#compareStage").dataset.ready === "true",
    { timeout: 30000 },
  );
}

async function closeCompare(target) {
  await target.keyboard.press("Escape");
  await target.waitForFunction(() => !document.querySelector("#compareDialog").open);
}

async function openExportPanel(target) {
  await target.evaluate(() => {
    const details = document.querySelector("#compareExportPanel");
    if (details && !details.open) details.open = true;
  });
  await target.waitForTimeout(80);
}

// Drags the divider line on the photo to a fraction (0 = left edge, 1 = right edge).
async function dragDivider(target, fraction) {
  const box = await target.locator("#compareScrub").boundingBox();
  const y = box.y + box.height / 2;
  const startX = box.x + box.width * 0.5;
  const endX = box.x + Math.max(1, Math.min(box.width - 1, box.width * fraction));
  await target.mouse.move(startX, y);
  await target.mouse.down();
  await target.mouse.move(endX, y, { steps: 8 });
  await target.mouse.up();
  await target.waitForTimeout(120);
}

function parseGif(bytes) {
  let offset = 0;
  const readByte = () => {
    if (offset >= bytes.length) throw new Error("Unexpected end of GIF");
    return bytes[offset++];
  };
  const readU16 = () => {
    const low = readByte();
    const high = readByte();
    return low | (high << 8);
  };
  const readString = (length) => {
    let text = "";
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(readByte());
    return text;
  };
  const skipSubBlocks = () => {
    for (;;) {
      const size = readByte();
      if (size === 0) return;
      offset += size;
    }
  };

  if (readString(6) !== "GIF89a") throw new Error("Not a GIF89a file");
  const width = readU16();
  const height = readU16();
  const packed = readByte();
  readByte();
  readByte();
  const tableSize = 2 ** ((packed & 7) + 1);
  offset += tableSize * 3;

  let loop = null;
  let delay = 0;
  const frames = [];
  while (offset < bytes.length) {
    const marker = readByte();
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = readByte();
      if (label === 0xf9) {
        readByte();
        readByte();
        delay = readU16();
        readByte();
        skipSubBlocks();
      } else if (label === 0xff) {
        const size = readByte();
        const app = readString(size);
        if (app === "NETSCAPE2.0") {
          const block = readByte();
          if (block === 3) {
            readByte();
            loop = readU16();
          }
        }
        skipSubBlocks();
      } else {
        skipSubBlocks();
      }
      continue;
    }
    if (marker === 0x2c) {
      readU16();
      readU16();
      const frameWidth = readU16();
      const frameHeight = readU16();
      const framePacked = readByte();
      frames.push({ width: frameWidth, height: frameHeight, delay, localTable: !!(framePacked & 0x80) });
      delay = 0;
      readByte();
      skipSubBlocks();
      continue;
    }
    throw new Error(`Unexpected GIF marker 0x${marker.toString(16)} at ${offset - 1}`);
  }

  return {
    header: "GIF89a",
    width,
    height,
    tableSize,
    frames: frames.length,
    delays: [...new Set(frames.map((frame) => frame.delay))],
    loop,
    frameSizes: [...new Set(frames.map((frame) => `${frame.width}x${frame.height}`))],
    localTables: frames.some((frame) => frame.localTable),
    trailer: bytes[bytes.length - 1] === 0x3b,
  };
}

try {
  await page.goto(URL, { waitUntil: "load" });
  await waitForApp(page);
  await page.locator("#emptyImport").waitFor({ state: "visible" });
  await page.waitForSelector("#offlineBadge:not([hidden])", { timeout: 20000 });
  await importSample(page);

  // Make a visible edit so before (left) and after (right) differ.
  await setSlider(page, "#adj-exposure", "1");
  await page.waitForTimeout(900);

  results.menuEnabled = await page.evaluate(() => {
    const item = document.querySelector("#compareOpen");
    return { disabled: item.disabled, label: item.textContent.trim() };
  });

  await openCompare(page);
  results.ready = await page.evaluate(() => {
    const canvas = document.querySelector("#compareCanvas");
    const dialog = document.querySelector("#compareDialog").getBoundingClientRect();
    return {
      canvas: { w: canvas.width, h: canvas.height },
      meta: document.querySelector("#compareMeta").textContent,
      format: document.querySelector("#compareFormat").value,
      videoDisabled: document.querySelector('#compareFormat option[value="video"]').disabled,
      credit: document.querySelector("#compareCredit").checked,
      interactive:
        document.querySelector("#compareScrub").getAttribute("aria-disabled") === "false",
      hasRange: !!document.querySelector("#compareSlider"),
      hasDivider: !!document.querySelector("#compareDivider"),
      exportPanelOpen: document.querySelector("#compareExportPanel").open,
      exportEnabled: !document.querySelector("#compareExport").disabled,
      playEnabled: !document.querySelector("#comparePlay").disabled,
      dialogWidth: Math.round(dialog.width),
      canvasVisible: canvas.getBoundingClientRect().height > 0,
      overlayCoversCanvas: (() => {
        const c = canvas.getBoundingClientRect();
        const o = document.querySelector("#compareScrub").getBoundingClientRect();
        return (
          Math.abs(c.width - o.width) <= 1.5 &&
          Math.abs(c.height - o.height) <= 1.5 &&
          Math.abs(c.left - o.left) <= 1.5
        );
      })(),
    };
  });

  const sidesAt = (fraction) => page.evaluate((frac) => {
    const canvas = document.querySelector("#compareCanvas");
    const ctx = canvas.getContext("2d");
    const { width: w, height: h } = canvas;
    const luminance = (x0, x1) => {
      const data = ctx.getImageData(x0, 0, Math.max(1, x1 - x0), h).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }
      return Math.round(sum / (data.length / 4));
    };
    const split = Math.round(w * frac);
    // Sample the left edge and right edge, well away from the divider.
    return {
      left: luminance(0, Math.floor(w * 0.08)),
      right: luminance(Math.floor(w * 0.92), w),
      nearLeftOfLine: split > w * 0.15 ? luminance(Math.floor(w * 0.05), Math.floor(w * 0.05) + 20) : null,
      nearRightOfLine: split < w * 0.85 ? luminance(Math.floor(w * 0.95), Math.floor(w * 0.95) + 20) : null,
    };
  }, fraction);

  results.sides = await sidesAt(0.5);
  // Exposure +1 makes the edited (after) side clearly brighter than the original.
  results.beforeAfterDiffer = results.sides.right > results.sides.left + 8;
  results.beforeIsLeftAtHalf = results.sides.left < results.sides.right;
  results.afterIsRightAtHalf = results.sides.right > results.sides.left;

  const readState = () => page.evaluate(() => {
    const scrub = document.querySelector("#compareScrub");
    const divider = document.querySelector("#compareDivider").getBoundingClientRect();
    const frame = document.querySelector("#compareFrame").getBoundingClientRect();
    return {
      value: scrub.getAttribute("aria-valuenow"),
      valueText: scrub.getAttribute("aria-valuetext"),
      output: document.querySelector("#compareSliderOut").textContent,
      dividerRatio: +((divider.left + divider.width / 2 - frame.left) / frame.width).toFixed(3),
    };
  });

  results.initial = await readState();

  // Drag the vertical line with the mouse to 20% of the width.
  await dragDivider(page, 0.2);
  results.dragged20 = { ...(await readState()), sides: await sidesAt(0.2) };
  results.dragged20.outputMatches = results.dragged20.output === `${results.dragged20.value}%`;

  // Far left: the line sits at the left edge, so the whole photo shows the edit.
  await dragDivider(page, 0);
  results.farLeft = { ...(await readState()), sides: await sidesAt(0) };

  // Far right: the line sits at the right edge, so the whole photo shows the original.
  await dragDivider(page, 1);
  results.farRight = { ...(await readState()), sides: await sidesAt(1) };

  // Keyboard on the divider line.
  await page.focus("#compareScrub");
  await page.keyboard.press("Home");
  results.keyHome = await readState();
  await page.keyboard.press("End");
  results.keyEnd = await readState();
  await page.keyboard.press("ArrowLeft");
  results.keyLeft = await readState();
  await dragDivider(page, 0.5);

  await openExportPanel(page);
  await page.click("#comparePlay");
  await page.waitForTimeout(300);
  results.playLabel = await page.textContent("#comparePlay");
  results.playMoves = Number(await page.getAttribute("#compareScrub", "aria-valuenow")) !== 50;
  await page.waitForTimeout(2100);
  results.playStops = (await page.textContent("#comparePlay")) === "Play sweep";
  await dragDivider(page, 0.5);
  await page.screenshot({ path: "docs/m6-01-compare-dialog.png" });

  // GIF export from the optional animation panel.
  await page.selectOption("#compareFormat", "gif");
  const [gifDownload] = await Promise.all([
    page.waitForEvent("download", { timeout: 120000 }),
    page.click("#compareExport"),
  ]);
  const gifPath = "docs/_compare.gif";
  await gifDownload.saveAs(gifPath);
  const gifBytes = await readFile(gifPath);
  await unlink(gifPath);

  results.gif = parseGif(gifBytes);
  results.gif.name = gifDownload.suggestedFilename();
  results.gif.bytes = gifBytes.length;
  await page.waitForFunction(() => !document.querySelector("#compareDialog").open, {
    timeout: 15000,
  });
  results.gifToasts = await page.locator(".toast").allTextContents();

  // Independent decode with Chromium's ImageDecoder (WebCodecs).
  results.gifDecode = await page.evaluate(async (base64) => {
    if (typeof ImageDecoder === "undefined") return { supported: false };
    try {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const decoder = new ImageDecoder({ data: bytes, type: "image/gif" });
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      const count = track.frameCount;
      const luminanceAt = async (index) => {
        const { image } = await decoder.decode({ frameIndex: index });
        const canvas = document.createElement("canvas");
        canvas.width = image.displayWidth;
        canvas.height = image.displayHeight;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) {
          sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        }
        const value = sum / (data.length / 4);
        image.close();
        return Math.round(value);
      };
      const values = [
        await luminanceAt(0),
        await luminanceAt(Math.floor(count / 2)),
        await luminanceAt(count - 1),
      ];
      decoder.close();
      return { supported: true, count, values };
    } catch (error) {
      return { supported: true, error: String(error) };
    }
  }, gifBytes.toString("base64"));
  results.gifDecodeBrighter =
    results.gifDecode.supported &&
    !results.gifDecode.error &&
    results.gifDecode.count === results.gif.frames &&
    results.gifDecode.values[2] > results.gifDecode.values[0] + 5;

  // Video export when this browser supports recording.
  await openCompare(page);
  results.videoSupport = await page.evaluate(() => ({
    disabled: document.querySelector('#compareFormat option[value="video"]').disabled,
    selected: document.querySelector("#compareFormat").value,
    meta: document.querySelector("#compareMeta").textContent,
  }));
  if (!results.videoSupport.disabled) {
    await openExportPanel(page);
    await page.selectOption("#compareFormat", "video");
    const [videoDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 60000 }),
      page.click("#compareExport"),
    ]);
    const extension = videoDownload.suggestedFilename().split(".").pop();
    const videoPath = `docs/_compare.${extension}`;
    await videoDownload.saveAs(videoPath);
    const videoBytes = await readFile(videoPath);
    await unlink(videoPath);
    results.video = {
      name: videoDownload.suggestedFilename(),
      bytes: videoBytes.length,
      extension,
      webm:
        videoBytes[0] === 0x1a &&
        videoBytes[1] === 0x45 &&
        videoBytes[2] === 0xdf &&
        videoBytes[3] === 0xa3,
      mp4: videoBytes.subarray(4, 8).toString("latin1") === "ftyp",
    };
    results.videoOk =
      (results.video.webm || results.video.mp4) && results.video.bytes > 5000;
    await page.waitForFunction(() => !document.querySelector("#compareDialog").open, {
      timeout: 15000,
    });
    results.videoToasts = await page.locator(".toast").allTextContents();
  } else {
    results.videoFallbackMeta = await page.textContent("#compareMeta");
    await closeCompare(page);
  }

  // MediaRecorder removed: the dialog must fall back to GIF, not break.
  const fallbackPage = await context.newPage();
  watch(fallbackPage, "fallback");
  await fallbackPage.addInitScript(() => {
    try {
      Object.defineProperty(window, "MediaRecorder", {
        value: undefined,
        configurable: true,
      });
    } catch {
      try {
        delete window.MediaRecorder;
      } catch {
        /* leave the browser default */
      }
    }
  });
  await fallbackPage.goto(URL, { waitUntil: "load" });
  await waitForApp(fallbackPage);
  await importSample(fallbackPage);
  await fallbackPage.waitForTimeout(500);
  await openCompare(fallbackPage);
  results.fallback = await fallbackPage.evaluate(() => ({
    format: document.querySelector("#compareFormat").value,
    videoDisabled: document.querySelector('#compareFormat option[value="video"]').disabled,
    meta: document.querySelector("#compareMeta").textContent,
    exportEnabled: !document.querySelector("#compareExport").disabled,
  }));
  await closeCompare(fallbackPage);
  await fallbackPage.close();

  // Phone layout: the dialog fits and its actions are reachable by scrolling.
  await page.setViewportSize({ width: 360, height: 640 });
  await page.waitForTimeout(300);
  await openCompare(page);
  await openExportPanel(page);
  results.mobile = await page.evaluate(() => {
    const dialog = document.querySelector("#compareDialog");
    const box = dialog.getBoundingClientRect();
    const canvas = document.querySelector("#compareCanvas").getBoundingClientRect();
    const overlay = document.querySelector("#compareScrub").getBoundingClientRect();
    const top = { canvasHeight: Math.round(canvas.height) };
    dialog.scrollTop = dialog.scrollHeight;
    const actions = document.querySelector(".compare-dialog .dialog-actions").getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      dialogFits:
        box.left >= -1 &&
        box.right <= window.innerWidth + 1 &&
        box.top >= -1 &&
        box.bottom <= window.innerHeight + 1,
      noHorizontalScroll: dialog.scrollWidth <= dialog.clientWidth + 1,
      canvasFits: canvas.width <= window.innerWidth + 1 && top.canvasHeight > 0,
      overlayMatches: Math.abs(overlay.width - canvas.width) <= 1.5 && Math.abs(overlay.left - canvas.left) <= 1.5,
      actionsVisible:
        actions.bottom <= window.innerHeight + 1 && actions.top >= -1,
    };
  });
  await page.screenshot({ path: "docs/m6-02-compare-mobile.png" });
  await closeCompare(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(300);

  // Prime the lazy compare module under the service worker, then go offline.
  await page.reload({ waitUntil: "load" });
  await waitForApp(page);
  await page.waitForSelector("#offlineBadge:not([hidden])", { timeout: 20000 });
  await importSample(page);
  await setSlider(page, "#adj-exposure", "0.7");
  await page.waitForTimeout(700);
  await openCompare(page);
  await closeCompare(page);

  await context.setOffline(true);
  try {
    await page.reload({ waitUntil: "load", timeout: 30000 });
    await waitForApp(page);
    await importSample(page);
    await setSlider(page, "#adj-exposure", "0.7");
    await page.waitForTimeout(700);
    await openCompare(page);
    await openExportPanel(page);
    await page.selectOption("#compareFormat", "gif");
    const [offlineDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 120000 }),
      page.click("#compareExport"),
    ]);
    const offlinePath = "docs/_compare-offline.gif";
    await offlineDownload.saveAs(offlinePath);
    const offlineBytes = await readFile(offlinePath);
    await unlink(offlinePath);
    results.offline = {
      online: await page.evaluate(() => navigator.onLine),
      header: offlineBytes.subarray(0, 6).toString("latin1"),
      bytes: offlineBytes.length,
      frames: parseGif(offlineBytes).frames,
      badge: await page.textContent("#offlineBadge"),
    };
    await page.waitForFunction(() => !document.querySelector("#compareDialog").open, {
      timeout: 15000,
    });
  } finally {
    await context.setOffline(false);
  }

  results.errors = errors;
  const pass =
    results.menuEnabled.disabled === false &&
    /before \/ after/i.test(results.menuEnabled.label) &&
    results.ready.canvas.w > 0 &&
    results.ready.canvas.h > 0 &&
    results.ready.canvasVisible &&
    results.ready.overlayCoversCanvas &&
    results.ready.interactive &&
    !results.ready.hasRange &&
    results.ready.hasDivider &&
    !results.ready.exportPanelOpen &&
    results.ready.exportEnabled &&
    results.ready.playEnabled &&
    results.ready.credit === false &&
    /2 s/.test(results.ready.meta) &&
    results.beforeAfterDiffer &&
    results.initial.value === "50" &&
    results.initial.output === "50%" &&
    Math.abs(results.initial.dividerRatio - 0.5) < 0.01 &&
    Math.abs(Number(results.dragged20.value) - 20) <= 2 &&
    results.dragged20.outputMatches &&
    Math.abs(results.dragged20.dividerRatio - 0.2) < 0.02 &&
    results.dragged20.sides.left < results.dragged20.sides.right &&
    results.farLeft.value === "0" &&
    results.farLeft.output === "0%" &&
    Math.abs(results.farLeft.dividerRatio) < 0.01 &&
    results.farLeft.sides.left > results.sides.left + 8 &&
    results.farLeft.sides.right > results.sides.right - 8 &&
    results.farRight.value === "100" &&
    results.farRight.output === "100%" &&
    Math.abs(results.farRight.dividerRatio - 1) < 0.01 &&
    results.farRight.sides.left < results.sides.left + 8 &&
    results.farRight.sides.right < results.sides.right - 8 &&
    results.keyHome.value === "0" &&
    results.keyEnd.value === "100" &&
    results.keyLeft.value === "98" &&
    results.playLabel === "Stop" &&
    results.playMoves &&
    results.playStops &&
    results.gif.header === "GIF89a" &&
    results.gif.frames === 20 &&
    results.gif.delays.length === 1 &&
    results.gif.delays[0] === 10 &&
    results.gif.loop === 0 &&
    results.gif.trailer &&
    results.gif.localTables === false &&
    results.gif.width <= 720 &&
    results.gif.height <= 720 &&
    results.gif.frameSizes.length === 1 &&
    results.gif.bytes > 20000 &&
    results.gif.name.endsWith(".gif") &&
    results.gifToasts.some((text) => /GIF exported/i.test(text)) &&
    results.gifDecodeBrighter &&
    (results.videoSupport.disabled
      ? /not available/i.test(results.videoSupport.meta)
      : !!(
          results.videoOk &&
          results.videoToasts.some((text) => /Video exported/i.test(text))
        )) &&
    results.fallback.format === "gif" &&
    results.fallback.videoDisabled &&
    /not available/i.test(results.fallback.meta) &&
    results.fallback.exportEnabled &&
    results.mobile.overflow === 0 &&
    results.mobile.dialogFits &&
    results.mobile.noHorizontalScroll &&
    results.mobile.canvasFits &&
    results.mobile.overlayMatches &&
    results.mobile.actionsVisible &&
    results.offline.header === "GIF89a" &&
    results.offline.frames === 20 &&
    results.offline.bytes > 20000 &&
    results.offline.online === false &&
    /offline/i.test(results.offline.badge) &&
    errors.length === 0;

  console.log(JSON.stringify(results, null, 2));
  console.log(
    pass
      ? "PASS: before/after on-image divider, drag + keyboard, optional GIF + video export, fallback, mobile and offline"
      : "FAIL",
  );
  process.exitCode = pass ? 0 : 1;
} finally {
  await browser.close();
}
