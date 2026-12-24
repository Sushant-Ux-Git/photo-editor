import {
  CROP_RATIOS,
  centeredSelection,
  constrainSelection,
  type Selection,
} from "../core/crop";
import { buildCurveLut, luminanceHistogram } from "../core/curves";
import { FILTER_PRESETS, applyFilter, getPreset } from "../core/filters";
import { computeLayerSize } from "../core/geometry";
import { warmEnhanceWorker } from "../core/enhance-runner";
import { History } from "../core/history";
import { encodeLutData, parseCube } from "../core/lut";
import { rasterizeMask } from "../core/mask";
import {
  clearStoredProject,
  deleteModel,
  listModels,
  loadStoredProject,
  saveModel,
  saveStoredProject,
  type ModelSummary,
} from "../core/idb";
import { loadPresets, storePresets, upsertPreset, type CustomPreset } from "../core/presets";
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_DISTORTION,
  DEFAULT_ENHANCE,
  DEFAULT_WHEEL,
  DEFAULT_WOBBLE,
  HSL_BANDS,
  defaultBalance,
  defaultCurves,
  defaultDistortion,
  defaultHslBands,
  isMaskable,
  newId,
  type AdjustmentParams,
  type BrushStroke,
  type CurveChannel,
  type DistortionKind,
  type DistortionParams,
  type FilterRecipe,
  type HslBandName,
  type Layer,
  type MaskableOp,
  type Op,
  type Project,
  type WobbleParams,
} from "../core/types";
import {
  autosave,
  clearAutosave,
  createProject,
  loadAutosave,
  parseProject,
  serializeProject,
} from "../core/project";
import { loadImage, renderProject } from "../core/render";
import {
  mergeAdjustmentSuggestion,
  suggestEnhancements,
  type EnhanceSuggestion,
} from "../core/suggest";
import { openCameraScan } from "./camera";
import { downloadBlob } from "./download";
import { applyTheme, loadTheme, saveTheme, watchSystemTheme, type ThemeChoice } from "./theme";
import { setupThemeSlider } from "./themeSlider";

const $ = <T extends HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el;
};

type OpOf<K extends Op["kind"]> = Extract<Op, { kind: K }>;

/* ------------------------------------------------------------------ elements */

const view = $<HTMLCanvasElement>("#view");
const overlay = $<HTMLCanvasElement>("#overlay");
const stage = $<HTMLDivElement>("#stage");
const dropzone = $<HTMLDivElement>("#dropzone");
const empty = $<HTMLDivElement>("#empty");
const emptyImport = $<HTMLButtonElement>("#emptyImport");
const status = $<HTMLParagraphElement>("#status");
const fileInput = $<HTMLInputElement>("#file");
const undoBtn = $<HTMLButtonElement>("#undo");
const redoBtn = $<HTMLButtonElement>("#redo");
const resetBtn = $<HTMLButtonElement>("#reset");
const cropToggle = $<HTMLButtonElement>("#cropToggle");
const cropApply = $<HTMLButtonElement>("#cropApply");
const cropCancel = $<HTMLButtonElement>("#cropCancel");
const cropHint = $<HTMLParagraphElement>("#cropHint");
const cropRatioSelect = $<HTMLSelectElement>("#cropRatio");
const removeBtn = $<HTMLButtonElement>("#removeImage");
const adjustments = $<HTMLDivElement>("#adjustments");
const suggestList = $<HTMLDivElement>("#suggestList");
const suggestHint = $<HTMLParagraphElement>("#suggestHint");
const wobblePanel = $<HTMLDivElement>("#wobble");
const distortPanel = $<HTMLDivElement>("#distort");
const distortKindSelect = $<HTMLSelectElement>("#distortKind");
const distortPlaceBtn = $<HTMLButtonElement>("#distortPlace");
const distortResetBtn = $<HTMLButtonElement>("#distortReset");
const effectsPanel = $<HTMLElement>("#panel-effects");
const enhanceStrength = $<HTMLInputElement>("#enhanceStrength");
const enhanceStrengthOut = $<HTMLOutputElement>("#enhanceStrengthOut");
const enhanceApplyBtn = $<HTMLButtonElement>("#enhanceApply");
const enhanceRemoveBtn = $<HTMLButtonElement>("#enhanceRemove");
const enhanceModelCount = $<HTMLParagraphElement>("#modelCount");
const modelAddBtn = $<HTMLButtonElement>("#modelAdd");
const modelClearBtn = $<HTMLButtonElement>("#modelClear");
const modelFileInput = $<HTMLInputElement>("#modelFile");
const filtersPanel = $<HTMLDivElement>("#filters");
const filterIntensity = $<HTMLInputElement>("#filterIntensity");
const filterIntensityOut = $<HTMLOutputElement>("#filterIntensityOut");
const filterIntensityWrap = $<HTMLDivElement>("#filterIntensityWrap");
const lookName = $<HTMLInputElement>("#lookName");
const lookSave = $<HTMLButtonElement>("#lookSave");
const rotLBtn = $<HTMLButtonElement>("#rotL");
const rotRBtn = $<HTMLButtonElement>("#rotR");
const flipHBtn = $<HTMLButtonElement>("#flipH");
const flipVBtn = $<HTMLButtonElement>("#flipV");
const wobbleResetBtn = $<HTMLButtonElement>("#wobbleReset");
const saveBtn = $<HTMLButtonElement>("#save");
const exportBtn = $<HTMLButtonElement>("#export");
const exportDialog = $<HTMLDialogElement>("#exportDialog");
const exportSize = $<HTMLSelectElement>("#exportSize");
const exportMeta = $<HTMLParagraphElement>("#exportMeta");
const exportOk = $<HTMLButtonElement>("#exportOk");
const exportFormatInputs = Array.from(
  document.querySelectorAll<HTMLInputElement>('input[name="exportFormat"]'),
);
const compareOpenBtn = $<HTMLButtonElement>("#compareOpen");
const cameraScanBtn = $<HTMLButtonElement>("#cameraScan");
const menuScanBtn = $<HTMLButtonElement>("#menuScan");
const cameraDialog = $<HTMLDialogElement>("#cameraDialog");
const shortcutsBtn = $<HTMLButtonElement>("#shortcutsBtn");
const shortcutsDialog = $<HTMLDialogElement>("#shortcuts");
const toolMenu = $<HTMLElement>("#tabs");
const confirmDialog = $<HTMLDialogElement>("#confirm");
const confirmTitle = $<HTMLHeadingElement>("#confirmTitle");
const confirmBody = $<HTMLDivElement>("#confirmBody");
const confirmOk = $<HTMLButtonElement>("#confirmOk");
const confirmExtra = $<HTMLButtonElement>("#confirmExtra");
const toasts = $<HTMLDivElement>("#toasts");
const themeToggle = $<HTMLButtonElement>("#themeToggle");
const offlineBadge = $<HTMLSpanElement>("#offlineBadge");
const projectMenu = $<HTMLDetailsElement>("#projectMenu");

const curveCanvas = $<HTMLCanvasElement>("#curveCanvas");
const curveChannels = $<HTMLDivElement>("#curveChannels");
const curveResetBtn = $<HTMLButtonElement>("#curveReset");
const wheelCanvas = $<HTMLCanvasElement>("#wheelCanvas");
const wheelStrength = $<HTMLInputElement>("#wheelStrength");
const wheelStrengthOut = $<HTMLOutputElement>("#wheelStrengthOut");
const wheelHint = $<HTMLSpanElement>("#wheelHint");
const wheelResetBtn = $<HTMLButtonElement>("#wheelReset");
const hslBandSelect = $<HTMLSelectElement>("#hslBand");
const hslSliders = $<HTMLDivElement>("#hslSliders");
const balanceRangeSelect = $<HTMLSelectElement>("#balanceRange");
const balanceSliders = $<HTMLDivElement>("#balanceSliders");
const balPreserve = $<HTMLInputElement>("#balPreserve");
const lutImportBtn = $<HTMLButtonElement>("#lutImport");
const lutRemoveBtn = $<HTMLButtonElement>("#lutRemove");
const lutFileInput = $<HTMLInputElement>("#lutFile");
const lutName = $<HTMLParagraphElement>("#lutName");
const lutStrength = $<HTMLInputElement>("#lutStrength");
const lutStrengthOut = $<HTMLOutputElement>("#lutStrengthOut");
const lutStrengthWrap = $<HTMLDivElement>("#lutStrengthWrap");
const maskTargetSelect = $<HTMLSelectElement>("#maskTarget");
const maskToolSelect = $<HTMLSelectElement>("#maskTool");
const maskSize = $<HTMLInputElement>("#maskSize");
const maskSizeOut = $<HTMLOutputElement>("#maskSizeOut");
const maskHardness = $<HTMLInputElement>("#maskHardness");
const maskHardnessOut = $<HTMLOutputElement>("#maskHardnessOut");
const maskOpacity = $<HTMLInputElement>("#maskOpacity");
const maskOpacityOut = $<HTMLOutputElement>("#maskOpacityOut");
const maskErase = $<HTMLInputElement>("#maskErase");
const maskInvertBtn = $<HTMLButtonElement>("#maskInvert");
const maskClearBtn = $<HTMLButtonElement>("#maskClear");
const maskShow = $<HTMLInputElement>("#maskShow");

/* --------------------------------------------------------------------- state */

type SliderKey = keyof AdjustmentParams;
type WobbleKey = keyof WobbleParams;

const SLIDER_GROUPS: Array<{
  title: string;
  items: Array<{ key: SliderKey; label: string; min: number; max: number; step: number }>;
}> = [
  {
    title: "Light",
    items: [
      { key: "exposure", label: "Exposure", min: -2, max: 2, step: 0.05 },
      { key: "contrast", label: "Contrast", min: -0.5, max: 0.5, step: 0.01 },
      { key: "highlights", label: "Highlights", min: -1, max: 1, step: 0.01 },
      { key: "shadows", label: "Shadows", min: -1, max: 1, step: 0.01 },
      { key: "whites", label: "Whites", min: -1, max: 1, step: 0.01 },
      { key: "blacks", label: "Blacks", min: -1, max: 1, step: 0.01 },
    ],
  },
  {
    title: "Colour",
    items: [
      { key: "saturation", label: "Saturation", min: -1, max: 1, step: 0.01 },
      { key: "vibrance", label: "Vibrance", min: -1, max: 1, step: 0.01 },
      { key: "temperature", label: "Temperature", min: -1, max: 1, step: 0.01 },
      { key: "tint", label: "Tint", min: -1, max: 1, step: 0.01 },
    ],
  },
  {
    title: "Detail",
    items: [
      { key: "clarity", label: "Clarity", min: -1, max: 1, step: 0.01 },
      { key: "sharpness", label: "Sharpness", min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    title: "Finish",
    items: [
      { key: "grain", label: "Grain", min: 0, max: 1, step: 0.01 },
      { key: "vignette", label: "Vignette", min: -1, max: 1, step: 0.01 },
    ],
  },
];

const WOBBLE_SLIDERS: Array<{
  key: WobbleKey;
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
}> = [
  { key: "amplitude", label: "Wobble", min: 0, max: 0.12, step: 0.005, digits: 3 },
  { key: "frequency", label: "Frequency", min: 0.5, max: 20, step: 0.5, digits: 1 },
];

type DistortKey = "radius" | "strength" | "frequency" | "falloff";

const DISTORT_SLIDERS: Array<{
  key: DistortKey;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: "percent" | "plain";
  digits: number;
  kinds?: DistortionKind[];
}> = [
  { key: "radius", label: "Radius", min: 2, max: 100, step: 1, unit: "percent", digits: 0 },
  { key: "strength", label: "Intensity", min: -100, max: 100, step: 1, unit: "percent", digits: 0 },
  {
    key: "frequency",
    label: "Frequency",
    min: 0.5,
    max: 12,
    step: 0.5,
    unit: "plain",
    digits: 1,
    kinds: ["ripple"],
  },
  { key: "falloff", label: "Soft edge", min: 0, max: 100, step: 1, unit: "percent", digits: 0 },
];

let project: Project | null = null;
let history: History<Project> | null = null;
let renderSeq = 0;
let autosaveWarning = false;
let storageMode: "pending" | "idb" | "local" | "none" = "pending";
let persistSeq = 0;
let enhancing = false;
let modelSummaries: ModelSummary[] = [];
let outputDims = { width: 0, height: 0 };

let cropMode = false;
let selection: Selection | null = null;
let dragOrigin: { x: number; y: number } | null = null;
let cropRatio: number | null = null;

type MaskMode = "off" | "brush" | "linear" | "radial";
let maskMode: MaskMode = "off";
let maskTargetId: string | null = null;
let activeStroke: BrushStroke | null = null;
let maskStart: { x: number; y: number } | null = null;

let placingCenter = false;
let distortDragging = false;
let distortFrame = 0;

let curvesChannel: CurveChannel = "rgb";
let curveDrag: number | null = null;
let curveDirty = false;
let curveHistogram: Float32Array | null = null;

let wheelDrag = false;

let hslBand: HslBandName = "red";
let balanceRange: "shadows" | "midtones" | "highlights" = "midtones";

let customPresets: CustomPreset[] = [];
let themeChoice: ThemeChoice = "system";
let autosaveTimer = 0;

const sliderEls = new Map<SliderKey, HTMLInputElement>();
const outputEls = new Map<SliderKey, HTMLOutputElement>();
const adjustGroupNotes = new Map<string, HTMLSpanElement>();
const wobbleEls = new Map<WobbleKey, HTMLInputElement>();
const wobbleOutEls = new Map<WobbleKey, HTMLOutputElement>();
const distortEls = new Map<DistortKey, HTMLInputElement>();
const distortOutEls = new Map<DistortKey, HTMLOutputElement>();
const distortWrapEls = new Map<DistortKey, HTMLDivElement>();
const hslEls = new Map<"hue" | "saturation" | "luminance", HTMLInputElement>();
const hslOuts = new Map<"hue" | "saturation" | "luminance", HTMLOutputElement>();
const balanceEls = new Map<"cr" | "mg" | "yb", HTMLInputElement>();
const balanceOuts = new Map<"cr" | "mg" | "yb", HTMLOutputElement>();

/* ------------------------------------------------------------------- helpers */

function activeLayer(p: Project): Layer | null {
  return p.layers.find((layer) => layer.id === p.activeLayerId) ?? p.layers[0] ?? null;
}

function lastOp<K extends Op["kind"]>(layer: Layer, kind: K): OpOf<K> | null {
  for (let i = layer.ops.length - 1; i >= 0; i -= 1) {
    const op = layer.ops[i];
    if (op.kind === kind) return op as OpOf<K>;
  }
  return null;
}

function opLabel(op: Op): string {
  switch (op.kind) {
    case "adjust":
      return "Adjustments";
    case "curves":
      return "Curves";
    case "hsl":
      return "HSL mix";
    case "balance":
      return "Colour balance";
    case "wheel":
      return "Colour wheel";
    case "lut":
      return `LUT · ${op.name}`;
    case "filter":
      return `Look · ${getPreset(op.preset)?.name ?? "custom"}`;
    default:
      return op.kind;
  }
}

function maskTargetOp(p: Project | null): MaskableOp | null {
  if (!p) return null;
  const layer = activeLayer(p);
  if (!layer) return null;
  const byId = maskTargetId
    ? layer.ops.find((op) => op.id === maskTargetId && isMaskable(op))
    : null;
  if (byId && isMaskable(byId)) return byId;
  for (let i = layer.ops.length - 1; i >= 0; i -= 1) {
    const candidate = layer.ops[i];
    if (isMaskable(candidate)) return candidate;
  }
  return null;
}

/* ---------------------------------------------------------------- confirm/toast */

interface ConfirmOptions {
  title: string;
  consequences: string[];
  confirmLabel: string;
  extraLabel?: string;
  onExtra?: () => void;
}

function askConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    confirmTitle.textContent = options.title;

    const list = document.createElement("ul");
    for (const item of options.consequences) {
      const li = document.createElement("li");
      li.textContent = item;
      list.appendChild(li);
    }
    confirmBody.replaceChildren(list);

    confirmOk.textContent = options.confirmLabel;
    confirmExtra.hidden = !options.extraLabel;
    confirmExtra.disabled = false;
    confirmExtra.textContent = options.extraLabel ?? "";

    const handleExtra = () => {
      options.onExtra?.();
      confirmExtra.disabled = true;
      confirmExtra.textContent = "Saved ✓";
    };
    const handleClose = () => {
      confirmExtra.removeEventListener("click", handleExtra);
      confirmDialog.removeEventListener("close", handleClose);
      resolve(confirmDialog.returnValue === "ok");
    };

    confirmExtra.addEventListener("click", handleExtra);
    confirmDialog.addEventListener("close", handleClose);
    confirmDialog.returnValue = "cancel";
    confirmDialog.showModal();
  });
}

const MAX_TOASTS = 3;
const toastByKey = new Map<string, HTMLDivElement>();
const toastTimers = new WeakMap<HTMLDivElement, { hide: number; remove: number }>();

function toast(message: string, tone: "info" | "warn" = "info", key?: string): void {
  const existing = key ? toastByKey.get(key) : undefined;
  if (existing) {
    window.clearTimeout(toastTimers.get(existing)?.hide ?? 0);
    window.clearTimeout(toastTimers.get(existing)?.remove ?? 0);
    existing.className = `toast${tone === "warn" ? " warn" : ""}`;
    existing.textContent = message;
    existing.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    requestAnimationFrame(() => existing.classList.add("shown"));
    scheduleToastHide(existing, key);
    return;
  }

  const el = document.createElement("div");
  el.className = `toast${tone === "warn" ? " warn" : ""}`;
  el.textContent = message;
  toasts.appendChild(el);
  if (key) toastByKey.set(key, el);

  while (toasts.children.length > MAX_TOASTS) {
    const oldest = toasts.firstElementChild as HTMLElement | null;
    if (!oldest) break;
    oldest.remove();
    for (const [k, node] of toastByKey) if (node === oldest) toastByKey.delete(k);
  }

  requestAnimationFrame(() => el.classList.add("shown"));
  scheduleToastHide(el, key);
}

function scheduleToastHide(el: HTMLDivElement, key?: string): void {
  const timers = { hide: 0, remove: 0 };
  timers.hide = window.setTimeout(() => {
    el.classList.remove("shown");
    timers.remove = window.setTimeout(() => {
      el.remove();
      if (key && toastByKey.get(key) === el) toastByKey.delete(key);
    }, 220);
  }, 2600);
  toastTimers.set(el, timers);
}

/* ------------------------------------------------------------------- tabs */

const tabs = Array.from(toolMenu.querySelectorAll<HTMLButtonElement>('[role="tab"]'));

function selectTab(id: string, focus = false): void {
  for (const tab of tabs) {
    const selected = tab.id === `tab-${id}`;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
    const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
    if (panel) panel.hidden = !selected;
  }
  if (id === "colour") {
    drawCurves();
    drawWheel();
  }
  if (id === "mask") syncMaskTargets();
  if (id !== "effects" && placingCenter) setPlacingCenter(false);
  drawOverlay();
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => {
    selectTab(tab.id.replace("tab-", ""));
  });
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const dir = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(index + dir + tabs.length) % tabs.length];
    selectTab(next.id.replace("tab-", ""), true);
  });
});

function openShortcuts(): void {
  if (!shortcutsDialog.open) shortcutsDialog.showModal();
}

/* ----------------------------------------------------------------- preview */

function previewCap(): number {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(640, window.innerWidth - 380);
  return Math.min(1800, Math.round(width * dpr));
}

function computeOutputDims(): { width: number; height: number } {
  if (!project) return { width: 0, height: 0 };
  const layer = activeLayer(project);
  if (!layer) return { width: 0, height: 0 };
  const width = project.width > 0 ? project.width : view.width;
  const height = project.height > 0 ? project.height : view.height;
  return computeLayerSize(width, height, layer.ops);
}

function persist(): void {
  if (!project) return;
  const snapshot = project;
  const seq = (persistSeq += 1);
  const localOk = autosave(snapshot, localStorage);
  autosaveWarning = !localOk;
  void saveStoredProject(snapshot).then((idbOk) => {
    if (seq !== persistSeq) return;
    storageMode = idbOk ? "idb" : localOk ? "local" : "none";
    autosaveWarning = !idbOk && !localOk;
    syncUi();
  });
}

async function restoreProject(): Promise<{
  project: Project;
  source: "idb" | "local";
} | null> {
  const fromDb = await loadStoredProject();
  const fromLocal = loadAutosave(localStorage);

  const stamp = (project: Project): number => Date.parse(project.updatedAt) || 0;
  if (fromDb && fromLocal && stamp(fromLocal) > stamp(fromDb)) {
    void saveStoredProject(fromLocal).then((ok) => {
      if (ok) storageMode = "idb";
      syncUi();
    });
    return { project: fromLocal, source: "local" };
  }
  if (fromDb) return { project: fromDb, source: "idb" };

  if (fromLocal) {
    void saveStoredProject(fromLocal).then((ok) => {
      if (ok) storageMode = "idb";
      syncUi();
    });
    return { project: fromLocal, source: "local" };
  }
  return null;
}

function scheduleAutosave(): void {
  window.clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(persist, 250);
}

// A local copy is written synchronously on unload; IndexedDB is given one last
// asynchronous write as well. Neither can be relied on if the tab is killed,
// but both cover normal navigation and closing.
window.addEventListener("pagehide", () => {
  if (!project) return;
  autosave(project, localStorage);
  void saveStoredProject(project);
});

/* ------------------------------------------------------------------- render */

/** Lower-resolution cap used while a control is being dragged. */
function interactiveCap(): number {
  return Math.min(previewCap(), 1024);
}

let liveFrame = 0;
let liveBusy = false;
let liveQueued = false;

function cancelLiveRender(): void {
  if (liveFrame) {
    cancelAnimationFrame(liveFrame);
    liveFrame = 0;
  }
  liveQueued = false;
}

/** Coalesces rapid slider input into one lightweight render per frame. */
function scheduleLiveRender(): void {
  if (liveFrame) return;
  liveFrame = requestAnimationFrame(() => {
    liveFrame = 0;
    void pumpLiveRender();
  });
}

async function pumpLiveRender(): Promise<void> {
  if (liveBusy) {
    liveQueued = true;
    return;
  }
  liveBusy = true;
  try {
    await render({ fast: true });
  } finally {
    liveBusy = false;
    if (liveQueued) {
      liveQueued = false;
      scheduleLiveRender();
    }
  }
}

async function render(options: { fast?: boolean } = {}): Promise<void> {
  if (!options.fast) cancelLiveRender();
  const seq = ++renderSeq;

  if (!project) {
    empty.hidden = false;
    syncUi();
    return;
  }

  const cap = options.fast ? interactiveCap() : previewCap();
  const canvas = await renderProject(project, cap);
  if (seq !== renderSeq) return;

  if (!canvas) {
    empty.hidden = false;
    syncUi();
    return;
  }

  view.width = canvas.width;
  view.height = canvas.height;
  const ctx = view.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, view.width, view.height);
    ctx.drawImage(canvas, 0, 0);
  }
  empty.hidden = true;
  overlay.width = view.width;
  overlay.height = view.height;

  if (options.fast) {
    // Keep drag frames cheap: skip the histogram, curves redraw and full UI sync.
    drawOverlay();
    return;
  }

  const image = ctx?.getImageData(0, 0, view.width, view.height);
  curveHistogram = image ? luminanceHistogram(image.data) : null;
  updateSuggestions(image ?? null);

  outputDims = computeOutputDims();
  drawOverlay();
  drawCurves();
  syncUi();
}

/* -------------------------------------------------------------------- UI sync */

/** Paints the filled portion of a range track via the --fill custom property. */
function paintRange(input: HTMLInputElement): void {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value);
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  input.style.setProperty("--fill", `${Math.max(0, Math.min(100, pct))}%`);
}

function paintAllRanges(): void {
  for (const input of document.querySelectorAll<HTMLInputElement>('input[type="range"]')) {
    paintRange(input);
  }
}

document.addEventListener(
  "input",
  (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.type === "range") paintRange(target);
  },
  true,
);

function syncUi(): void {
  undoBtn.disabled = !history?.canUndo;
  redoBtn.disabled = !history?.canRedo;
  cropApply.disabled = !(selection && selection.w > 8 && selection.h > 8);
  cropHint.hidden = !cropMode;
  cropRatioSelect.disabled = !cropMode;
  removeBtn.hidden = !project;

  const hasImage = project !== null;
  if (!hasImage && placingCenter) setPlacingCenter(false);
  for (const input of sliderEls.values()) input.disabled = !hasImage;
  for (const input of wobbleEls.values()) input.disabled = !hasImage;
  for (const input of distortEls.values()) input.disabled = !hasImage;
  for (const input of hslEls.values()) input.disabled = !hasImage;
  for (const input of balanceEls.values()) input.disabled = !hasImage;
  rotLBtn.disabled = !hasImage;
  rotRBtn.disabled = !hasImage;
  flipHBtn.disabled = !hasImage;
  flipVBtn.disabled = !hasImage;
  cropToggle.disabled = !hasImage;
  wobbleResetBtn.disabled = !hasImage;
  distortKindSelect.disabled = !hasImage;
  distortPlaceBtn.disabled = !hasImage;
  distortResetBtn.disabled = !hasImage;
  saveBtn.disabled = !hasImage;
  exportBtn.disabled = !hasImage;
  compareOpenBtn.disabled = !hasImage;
  resetBtn.disabled = !hasImage;
  hslBandSelect.disabled = !hasImage;
  balanceRangeSelect.disabled = !hasImage;
  balPreserve.disabled = !hasImage;
  lutImportBtn.disabled = !hasImage;
  maskToolSelect.disabled = !hasImage;
  maskSize.disabled = !hasImage;
  maskHardness.disabled = !hasImage;
  maskOpacity.disabled = !hasImage;
  maskErase.disabled = !hasImage;
  maskInvertBtn.disabled = !hasImage;
  maskClearBtn.disabled = !hasImage;
  maskShow.disabled = !hasImage;
  curveResetBtn.disabled = !hasImage;
  wheelStrength.disabled = !hasImage;
  wheelResetBtn.disabled = !hasImage;
  enhanceStrength.disabled = !hasImage || enhancing;

  syncFilters();
  syncMaskTargets();
  syncLut();
  syncEnhance();

  if (!project) {
    updateSuggestions(null);
    status.textContent = "No image loaded";
    status.title = "";
    drawCurves();
    syncWheelControls();
    paintAllRanges();
    return;
  }

  const layer = activeLayer(project);
  const ops = layer ? layer.ops.length : 0;
  const saved = autosaveWarning ? " · not autosaved" : " · autosaved";
  outputDims = computeOutputDims();
  status.textContent = `${outputDims.width}×${outputDims.height} · ${ops} edit${ops === 1 ? "" : "s"} · ${project.name}${saved}`;
  status.title = autosaveWarning
    ? "Autosave failed in IndexedDB and localStorage. Download a project file instead."
    : storageMode === "idb"
      ? "Saved in IndexedDB for this browser; the app also works offline after the first load. Preview is scaled down, exports use full resolution."
      : "Preview is scaled down; exports use the full resolution";

  drawCurves();
  syncWheelControls();
  paintAllRanges();
}

function commit(next: Project): void {
  next.updatedAt = new Date().toISOString();
  project = next;
  history?.push(next);
  persist();
  void render();
  syncUi();
}

/** Records the current (already mutated) project as one undoable step. */
function commitCurrent(): void {
  if (!project || !history) return;
  project.updatedAt = new Date().toISOString();
  history.push(project);
  persist();
  void render();
  syncUi();
}

/* --------------------------------------------------------------- adjustments */

function buildSliders(): void {
  for (const [index, group] of SLIDER_GROUPS.entries()) {
    const details = document.createElement("details");
    details.className = "section tool-section";
    details.open = index === 0;

    const summary = document.createElement("summary");
    const title = document.createElement("span");
    title.textContent = group.title;
    const note = document.createElement("span");
    note.className = "section-meta adjust-group-note";
    note.textContent = `${group.items.length} controls`;
    summary.append(title, note);

    const body = document.createElement("div");
    body.className = "section-body sliders";
    details.append(summary, body);
    adjustments.appendChild(details);
    adjustGroupNotes.set(group.title, note);

    for (const def of group.items) {
      const wrap = document.createElement("div");
      wrap.className = "slider";

      const label = document.createElement("label");
      label.htmlFor = `adj-${def.key}`;
      label.textContent = def.label;

      const out = document.createElement("output");
      out.textContent = "0";
      label.appendChild(out);

      const input = document.createElement("input");
      input.type = "range";
      input.id = `adj-${def.key}`;
      input.min = String(def.min);
      input.max = String(def.max);
      input.step = String(def.step);
      input.value = "0";

      input.addEventListener("input", () => {
        const value = Number(input.value);
        out.textContent = value.toFixed(2);
        applyLiveAdjustment(def.key, value);
      });
      input.addEventListener("change", () => commitCurrent());

      sliderEls.set(def.key, input);
      outputEls.set(def.key, out);
      wrap.append(label, input);
      body.appendChild(wrap);
    }
  }

  for (const def of WOBBLE_SLIDERS) {
    const wrap = document.createElement("div");
    wrap.className = "slider";

    const label = document.createElement("label");
    label.htmlFor = `wob-${def.key}`;
    label.textContent = def.label;

    const out = document.createElement("output");
    out.textContent = "0";
    label.appendChild(out);

    const input = document.createElement("input");
    input.type = "range";
    input.id = `wob-${def.key}`;
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    input.value = String(DEFAULT_WOBBLE[def.key]);

    input.addEventListener("input", () => {
      const value = Number(input.value);
      out.textContent = value.toFixed(def.digits);
      applyLiveWobble(def.key, value);
    });
    input.addEventListener("change", () => commitCurrent());

    wobbleEls.set(def.key, input);
    wobbleOutEls.set(def.key, out);
    wrap.append(label, input);
    wobblePanel.appendChild(wrap);
  }

  for (const def of DISTORT_SLIDERS) {
    const wrap = document.createElement("div");
    wrap.className = "slider";

    const label = document.createElement("label");
    label.htmlFor = `dist-${def.key}`;
    label.textContent = def.label;

    const out = document.createElement("output");
    out.textContent = formatDistortValue(def, distortUiValue(def.key, DEFAULT_DISTORTION[def.key]));
    label.appendChild(out);

    const input = document.createElement("input");
    input.type = "range";
    input.id = `dist-${def.key}`;
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    input.value = String(distortUiValue(def.key, DEFAULT_DISTORTION[def.key]));

    input.addEventListener("input", () => {
      const uiValue = Number(input.value);
      out.textContent = formatDistortValue(def, uiValue);
      applyLiveDistortion(def.key, distortParamValue(def.key, uiValue));
    });
    input.addEventListener("change", () => commitCurrent());

    distortEls.set(def.key, input);
    distortOutEls.set(def.key, out);
    distortWrapEls.set(def.key, wrap);
    wrap.append(label, input);
    distortPanel.appendChild(wrap);
  }
}

function distortUiValue(key: DistortKey, value: number): number {
  return key === "frequency" ? value : Math.round(value * 100);
}

function distortParamValue(key: DistortKey, uiValue: number): number {
  return key === "frequency" ? uiValue : uiValue / 100;
}

function formatDistortValue(
  def: (typeof DISTORT_SLIDERS)[number],
  uiValue: number,
): string {
  if (def.unit === "percent") return `${Math.round(uiValue)}%`;
  return uiValue.toFixed(def.digits);
}

/** One open section at a time keeps long tool panels short and scannable. */
function setupAccordions(root: ParentNode): void {
  const sections = Array.from(root.querySelectorAll<HTMLDetailsElement>("details.section"));
  for (const section of sections) {
    const summary = section.querySelector<HTMLElement>("summary");
    if (!summary) continue;
    summary.addEventListener("click", () => {
      if (section.open) return;
      for (const other of sections) {
        if (other !== section && other.open) other.open = false;
      }
    });
  }
}

function setupProjectMenu(): void {
  for (const button of projectMenu.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      projectMenu.open = false;
    });
  }
  document.addEventListener("pointerdown", (event) => {
    if (!projectMenu.open) return;
    if (event.target instanceof Node && !projectMenu.contains(event.target)) {
      projectMenu.open = false;
    }
  });
  projectMenu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    projectMenu.open = false;
    projectMenu.querySelector("summary")?.focus();
  });
}

function syncSliders(): void {
  const params = project ? lastOp(activeLayer(project) ?? { ops: [] } as unknown as Layer, "adjust") : null;
  const values = params ? params.params : DEFAULT_ADJUSTMENTS;
  for (const group of SLIDER_GROUPS) {
    let changed = 0;
    for (const def of group.items) {
      const value = values[def.key];
      const input = sliderEls.get(def.key);
      const out = outputEls.get(def.key);
      if (input) input.value = String(value);
      if (out) out.textContent = Number(value).toFixed(2);
      if (Math.abs(Number(value) - DEFAULT_ADJUSTMENTS[def.key]) > 1e-6) changed += 1;
    }
    const note = adjustGroupNotes.get(group.title);
    if (note) {
      note.textContent = changed ? `${changed} changed` : `${group.items.length} controls`;
    }
  }

  const wobble = project ? lastOp(activeLayer(project) ?? ({ ops: [] } as unknown as Layer), "wobble") : null;
  for (const def of WOBBLE_SLIDERS) {
    const value = wobble
      ? wobble.params[def.key]
      : def.key === "amplitude"
        ? 0
        : DEFAULT_WOBBLE.frequency;
    const input = wobbleEls.get(def.key);
    const out = wobbleOutEls.get(def.key);
    if (input) input.value = String(value);
    if (out) out.textContent = Number(value).toFixed(def.digits);
  }

  const distortion = project
    ? lastOp(activeLayer(project) ?? ({ ops: [] } as unknown as Layer), "distortion")
    : null;
  const kind = distortion?.params.kind ?? (distortKindSelect.value as DistortionKind) ?? "swirl";
  distortKindSelect.value = kind;
  const defaults = defaultDistortion(kind);
  for (const def of DISTORT_SLIDERS) {
    const value = distortion ? distortion.params[def.key] : defaults[def.key];
    const uiValue = distortUiValue(def.key, value);
    const input = distortEls.get(def.key);
    const out = distortOutEls.get(def.key);
    const wrap = distortWrapEls.get(def.key);
    if (input) input.value = String(uiValue);
    if (out) out.textContent = formatDistortValue(def, uiValue);
    if (wrap) wrap.hidden = def.kinds ? !def.kinds.includes(kind) : false;
  }

  syncEnhance();
  syncModelCount();
}

function applyLiveAdjustment(key: SliderKey, value: number): void {
  if (!project) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;

  let adjust = lastOp(layer, "adjust");
  if (!adjust) {
    adjust = { id: newId("op"), kind: "adjust", params: { ...DEFAULT_ADJUSTMENTS } };
    layer.ops.push(adjust);
  }
  adjust.params[key] = value;
  project = next;
  scheduleAutosave();
  scheduleLiveRender();
}

function applyLiveWobble(key: WobbleKey, value: number): void {
  if (!project) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;

  let wobble = lastOp(layer, "wobble");
  if (!wobble) {
    if (value <= 0) return;
    wobble = { id: newId("op"), kind: "wobble", params: { ...DEFAULT_WOBBLE } };
    layer.ops.push(wobble);
  }
  wobble.params[key] = value;
  project = next;
  scheduleAutosave();
  scheduleLiveRender();
}

function currentDistortion(): OpOf<"distortion"> | null {
  if (!project) return null;
  const layer = activeLayer(project);
  return layer ? lastOp(layer, "distortion") : null;
}

function applyLiveDistortion(key: DistortKey, value: number): void {
  if (!project) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;

  let op = lastOp(layer, "distortion");
  if (!op) {
    const kind = distortKindSelect.value as DistortionKind;
    op = { id: newId("op"), kind: "distortion", params: defaultDistortion(kind) };
    layer.ops.push(op);
  }
  op.params[key] = value;
  project = next;
  scheduleAutosave();
  scheduleLiveRender();
}

function pushOp(op: Op): void {
  if (!project) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;
  layer.ops.push(op);
  commit(next);
}

/* ------------------------------------------------------- smart suggestions */

let currentSuggestions: EnhanceSuggestion[] = [];
let suggestionSignature: string | null = null;

function renderSuggestionState(
  suggestions: EnhanceSuggestion[],
  hasImage: boolean,
): void {
  currentSuggestions = suggestions;
  const signature = JSON.stringify([
    hasImage,
    suggestions.map((item) => [item.id, item.label, item.detail]),
  ]);
  if (signature === suggestionSignature) return;
  suggestionSignature = signature;

  const fragment = document.createDocumentFragment();
  for (const suggestion of suggestions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `suggest-card${suggestion.apply.type === "enhance" ? " primary" : ""}`;
    button.dataset.id = suggestion.id;
    button.title = `${suggestion.label} — ${suggestion.detail}`;
    const label = document.createElement("strong");
    label.textContent = suggestion.label;
    const detail = document.createElement("small");
    detail.textContent = suggestion.detail;
    button.append(label, detail);
    fragment.appendChild(button);
  }
  suggestList.replaceChildren(fragment);

  if (!hasImage) {
    suggestHint.textContent =
      "Import a photo to get one-tap fixes based on its light and colour. Nothing leaves this browser.";
  } else if (suggestions.length === 0) {
    suggestHint.textContent =
      "Looks balanced — no strong fixes found. You can still refine it with the controls below.";
  } else {
    suggestHint.textContent =
      "Tuned locally from this photo's light and colour. Tap one to apply — every suggestion is undoable.";
  }
}

function updateSuggestions(image: ImageData | null): void {
  if (!image) {
    renderSuggestionState([], false);
    return;
  }
  const suggestions = suggestEnhancements(image.data, image.width, image.height, 4);
  renderSuggestionState(suggestions, true);
}

function syncSuggestionButtons(): void {
  const disabled = !project || enhancing;
  for (const button of suggestList.querySelectorAll<HTMLButtonElement>("button")) {
    button.disabled = disabled;
  }
}

async function applySuggestion(id: string): Promise<void> {
  if (!project || enhancing) return;
  const suggestion = currentSuggestions.find((item) => item.id === id);
  if (!suggestion) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;

  if (suggestion.apply.type === "adjust") {
    let adjust = lastOp(layer, "adjust");
    if (!adjust) {
      adjust = { id: newId("op"), kind: "adjust", params: { ...DEFAULT_ADJUSTMENTS } };
      layer.ops.push(adjust);
    }
    adjust.params = mergeAdjustmentSuggestion(adjust.params, suggestion.apply.changes);
    commit(next);
    syncSliders();
    toast(`Applied · ${suggestion.label}`, "info", "suggest");
    return;
  }

  const params = { ...suggestion.apply.params };
  const existing = lastOp(layer, "enhance");
  if (existing) existing.params = params;
  else layer.ops.push({ id: newId("op"), kind: "enhance", params });

  enhancing = true;
  enhanceApplyBtn.textContent = "Enhancing…";
  enhanceApplyBtn.disabled = true;
  enhanceRemoveBtn.disabled = true;
  syncSuggestionButtons();
  try {
    await commitAndRender(next);
    toast(`Applied · ${suggestion.label}`, "info", "suggest");
  } finally {
    enhancing = false;
    enhanceApplyBtn.textContent = "Apply enhance";
    syncEnhance();
    syncSuggestionButtons();
  }
}

suggestList.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLButtonElement>(".suggest-card");
  if (!button || button.disabled) return;
  void applySuggestion(button.dataset.id ?? "");
});

/* ------------------------------------------------------------------ enhance */

function currentEnhance(): OpOf<"enhance"> | null {
  if (!project) return null;
  const layer = activeLayer(project);
  return layer ? lastOp(layer, "enhance") : null;
}

function enhancePercent(): number {
  return Math.max(10, Math.min(100, Number(enhanceStrength.value) || 60));
}

function syncEnhance(): void {
  const op = currentEnhance();
  if (op) enhanceStrength.value = String(Math.round(op.params.strength * 100));
  enhanceStrengthOut.textContent = `${Math.round(Number(enhanceStrength.value))}%`;
  enhanceApplyBtn.disabled = !project || enhancing;
  enhanceRemoveBtn.disabled = !project || enhancing || !op;
  syncSuggestionButtons();
}

/** Commits an async-op edit once the worker render has finished. */
function commitAndRender(next: Project): Promise<void> {
  next.updatedAt = new Date().toISOString();
  project = next;
  history?.push(next);
  persist();
  return render().then(() => syncUi());
}

function syncModelCount(): void {
  const count = modelSummaries.length;
  modelClearBtn.disabled = count === 0;
  if (count === 0) {
    enhanceModelCount.textContent =
      "No model files stored. Only add models you are licensed to use.";
    return;
  }
  const bytes = modelSummaries.reduce((sum, model) => sum + model.size, 0);
  const size =
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  enhanceModelCount.textContent = `${count} model file${count === 1 ? "" : "s"} stored offline · ${size}. Only add models you are licensed to use.`;
}

async function refreshModels(): Promise<void> {
  modelSummaries = await listModels();
  syncModelCount();
}

enhanceStrength.addEventListener("input", () => {
  enhanceStrengthOut.textContent = `${Math.round(Number(enhanceStrength.value))}%`;
});

enhanceApplyBtn.addEventListener("click", () => {
  void (async () => {
    if (!project || enhancing) return;
    const next = structuredClone(project);
    const layer = activeLayer(next);
    if (!layer) return;

    const params = { ...DEFAULT_ENHANCE, strength: enhancePercent() / 100 };
    const existing = lastOp(layer, "enhance");
    if (existing) {
      existing.params = params;
    } else {
      layer.ops.push({ id: newId("op"), kind: "enhance", params });
    }

    enhancing = true;
    enhanceApplyBtn.textContent = "Enhancing…";
    enhanceApplyBtn.disabled = true;
    enhanceRemoveBtn.disabled = true;
    syncSuggestionButtons();
    try {
      await commitAndRender(next);
      toast("Enhance applied · local and offline", "info", "enhance");
    } finally {
      enhancing = false;
      enhanceApplyBtn.textContent = "Apply enhance";
      syncEnhance();
    }
  })();
});

enhanceRemoveBtn.addEventListener("click", () => {
  void (async () => {
    if (!project) return;
    const layer = activeLayer(project);
    if (!layer?.ops.some((op) => op.kind === "enhance")) {
      toast("No enhance to remove");
      return;
    }
    const ok = await askConfirm({
      title: "Remove the enhance edit?",
      consequences: [
        "Only the on-device enhance step is removed",
        "Wobble, distortion, colour and other edits stay applied",
        "Undoable with Ctrl+Z",
      ],
      confirmLabel: "Remove enhance",
    });
    if (!ok || !project) return;

    const next = structuredClone(project);
    const target = activeLayer(next);
    if (!target) return;
    target.ops = target.ops.filter((op) => op.kind !== "enhance");
    commit(next);
    syncSliders();
    toast("Enhance removed", "info", "enhance");
  })();
});

modelAddBtn.addEventListener("click", () => modelFileInput.click());

modelFileInput.addEventListener("change", () => {
  void (async () => {
    const file = modelFileInput.files?.[0];
    modelFileInput.value = "";
    if (!file) return;
    if (file.size > 250 * 1024 * 1024) {
      toast("Model is larger than the 250 MB local limit", "warn");
      return;
    }
    const saved = await saveModel({
      name: file.name,
      type: file.type || "application/octet-stream",
      blob: file,
    });
    if (!saved) {
      toast("Could not store the model in IndexedDB", "warn", "models");
      return;
    }
    await refreshModels();
    toast(`Model stored offline · ${file.name}`, "info", "models");
  })();
});

modelClearBtn.addEventListener("click", () => {
  void (async () => {
    if (modelSummaries.length === 0) return;
    const ok = await askConfirm({
      title: "Remove every stored model file?",
      consequences: [
        `${modelSummaries.length} file${modelSummaries.length === 1 ? "" : "s"} will be deleted from this browser`,
        "Project edits are not affected",
        "You can add the licensed files again later",
      ],
      confirmLabel: "Clear models",
    });
    if (!ok) return;
    await Promise.all(modelSummaries.map((model) => deleteModel(model.id)));
    await refreshModels();
    toast("Stored model files cleared", "info", "models");
  })();
});

/* ------------------------------------------------------------------- curves */

function currentCurves(): OpOf<"curves"> | null {
  if (!project) return null;
  const layer = activeLayer(project);
  return layer ? lastOp(layer, "curves") : null;
}

function ensureCurvesOp(): OpOf<"curves"> | null {
  if (!project) return null;
  const existing = currentCurves();
  if (existing) return existing;

  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return null;
  const op: OpOf<"curves"> = { id: newId("op"), kind: "curves", channels: defaultCurves() };
  layer.ops.push(op);
  project = next;
  return op;
}

function drawCurves(): void {
  const ctx = curveCanvas.getContext("2d");
  if (!ctx) return;
  const w = curveCanvas.width;
  const h = curveCanvas.height;

  ctx.clearRect(0, 0, w, h);

  const style = getComputedStyle(document.documentElement);
  const line = style.getPropertyValue("--line").trim() || "#2b303a";
  const accent = style.getPropertyValue("--accent").trim() || "#4f8cff";

  if (curveHistogram) {
    ctx.fillStyle = style.getPropertyValue("--curve-hist").trim() || "rgba(140,150,170,0.22)";
    const bins = curveHistogram.length;
    for (let i = 0; i < bins; i += 1) {
      const barW = w / bins;
      const barH = curveHistogram[i] * (h - 8);
      ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 0.5), barH);
    }
  }

  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i += 1) {
    const x = (w * i) / 4;
    const y = (h * i) / 4;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const curves = currentCurves();
  const points = curves ? curves.channels[curvesChannel] : defaultCurves()[curvesChannel];
  const lut = buildCurveLut(points);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 256; i += 1) {
    const x = (i / 255) * w;
    const y = h - (lut[i] / 255) * h;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  for (const point of points) {
    const x = point.x * w;
    const y = h - point.y * h;
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
  }
}

function curvePointFromEvent(event: PointerEvent | MouseEvent): { x: number; y: number } {
  const rect = curveCanvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = 1 - (event.clientY - rect.top) / rect.height;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

function findCurvePoint(points: Array<{ x: number; y: number }>, x: number, y: number): number {
  const threshold = 10 / curveCanvas.getBoundingClientRect().width;
  let best = -1;
  let bestDist = threshold;
  points.forEach((point, index) => {
    const dist = Math.hypot(point.x - x, point.y - y);
    if (dist <= bestDist) {
      best = index;
      bestDist = dist;
    }
  });
  return best;
}

function curvePointerDown(event: PointerEvent): void {
  if (!project) return;
  const op = ensureCurvesOp();
  if (!op) return;
  const points = op.channels[curvesChannel];
  const { x, y } = curvePointFromEvent(event);
  let index = findCurvePoint(points, x, y);

  if (index < 0) {
    points.push({ x, y });
    points.sort((a, b) => a.x - b.x);
    index = points.findIndex((point) => point.x === x && point.y === y);
  }

  curveDrag = index;
  curveDirty = false;
  curveCanvas.setPointerCapture(event.pointerId);
  drawCurves();
}

function curvePointerMove(event: PointerEvent): void {
  if (curveDrag === null) return;
  const op = currentCurves();
  if (!op) return;
  const points = op.channels[curvesChannel];
  const point = points[curveDrag];
  if (!point) return;

  const { x, y } = curvePointFromEvent(event);
  const prev = points[curveDrag - 1];
  const next = points[curveDrag + 1];
  const minX = prev ? prev.x + 0.005 : 0;
  const maxX = next ? next.x - 0.005 : 1;
  point.x = Math.min(maxX, Math.max(minX, x));
  point.y = y;
  curveDirty = true;
  drawCurves();
}

function curvePointerUp(): void {
  if (curveDrag === null) return;
  curveDrag = null;
  if (curveDirty) {
    curveDirty = false;
    commitCurrent();
  } else {
    void render();
  }
}

function removeCurvePoint(event: MouseEvent): void {
  const op = currentCurves();
  if (!op) return;
  const points = op.channels[curvesChannel];
  const { x, y } = curvePointFromEvent(event);
  const index = findCurvePoint(points, x, y);
  if (index <= 0 || index >= points.length - 1) return;
  points.splice(index, 1);
  commitCurrent();
  toast("Curve point removed");
}

function syncCurveChannels(): void {
  for (const button of curveChannels.querySelectorAll<HTMLButtonElement>("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.channel === curvesChannel));
  }
}

/* ------------------------------------------------------------- colour wheel */

function currentWheel(): OpOf<"wheel"> | null {
  if (!project) return null;
  const layer = activeLayer(project);
  return layer ? lastOp(layer, "wheel") : null;
}

function ensureWheelOp(): OpOf<"wheel"> | null {
  if (!project) return null;
  const existing = currentWheel();
  if (existing) return existing;

  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return null;
  const op: OpOf<"wheel"> = { id: newId("op"), kind: "wheel", params: { ...DEFAULT_WHEEL } };
  layer.ops.push(op);
  project = next;
  return op;
}

function wheelHueFromEvent(event: PointerEvent): number {
  const rect = wheelCanvas.getBoundingClientRect();
  const dx = event.clientX - (rect.left + rect.width / 2);
  const dy = event.clientY - (rect.top + rect.height / 2);
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return (deg + 90 + 360) % 360;
}

function drawWheel(): void {
  const ctx = wheelCanvas.getContext("2d");
  if (!ctx) return;

  const size = wheelCanvas.width;
  const cx = size / 2;
  const cy = size / 2;
  const outer = size / 2 - 5;
  const inner = outer * 0.6;
  const mid = (outer + inner) / 2;

  ctx.clearRect(0, 0, size, size);

  // Smooth 1° hue ring, drawn with overlapping segments so no seams appear.
  ctx.lineWidth = outer - inner;
  for (let hue = 0; hue < 360; hue += 1) {
    const start = ((hue - 90 - 1) * Math.PI) / 180;
    const end = ((hue - 90 + 1) * Math.PI) / 180;
    ctx.beginPath();
    ctx.arc(cx, cy, mid, start, end);
    ctx.strokeStyle = `hsl(${hue} 92% 52%)`;
    ctx.stroke();
  }

  const op = currentWheel();
  const params = op ? op.params : DEFAULT_WHEEL;
  const strength = Math.min(1, Math.max(0, params.strength));
  const angle = ((params.hue - 90) * Math.PI) / 180;

  // Central swatch hints at the chosen hue; it is muted at zero strength.
  ctx.beginPath();
  ctx.arc(cx, cy, inner * 0.72, 0, Math.PI * 2);
  ctx.globalAlpha = 0.55 + strength * 0.45;
  ctx.fillStyle = `hsl(${params.hue} 80% 52%)`;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(0,0,0,0.18)";
  ctx.stroke();

  const hx = cx + Math.cos(angle) * mid;
  const hy = cy + Math.sin(angle) * mid;
  ctx.beginPath();
  ctx.arc(hx, hy, 9, 0, Math.PI * 2);
  ctx.fillStyle = `hsl(${params.hue} 100% 50%)`;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.stroke();
}

function syncWheelControls(): void {
  const op = currentWheel();
  const params = op ? op.params : DEFAULT_WHEEL;
  const percent = Math.round(params.strength * 100);

  wheelStrength.value = String(percent);
  wheelStrengthOut.textContent = `${percent}%`;
  wheelHint.textContent =
    percent > 0
      ? `${Math.round(params.hue)}° tint at ${percent}%`
      : "Drag the ring · 0% leaves the photo untouched";

  drawWheel();
}

function setWheelHueFromEvent(event: PointerEvent): void {
  if (!project) return;
  const op = ensureWheelOp();
  if (!op) return;

  op.params.hue = Math.round(wheelHueFromEvent(event));
  // A ring click with zero strength would look broken, so give it a default.
  if (op.params.strength <= 0.0001) op.params.strength = 0.35;

  syncWheelControls();
  scheduleAutosave();
  scheduleLiveRender();
}

function wheelPointerDown(event: PointerEvent): void {
  if (!project) return;
  wheelDrag = true;
  wheelCanvas.setPointerCapture(event.pointerId);
  setWheelHueFromEvent(event);
}

function wheelPointerMove(event: PointerEvent): void {
  if (!wheelDrag) return;
  setWheelHueFromEvent(event);
}

function wheelPointerUp(): void {
  if (!wheelDrag) return;
  wheelDrag = false;
  commitCurrent();
}

/* ---------------------------------------------------------------------- HSL */

function currentHsl(): OpOf<"hsl"> | null {
  if (!project) return null;
  const layer = activeLayer(project);
  return layer ? lastOp(layer, "hsl") : null;
}

function ensureHslOp(): OpOf<"hsl"> | null {
  if (!project) return null;
  const existing = currentHsl();
  if (existing) return existing;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return null;
  const op: OpOf<"hsl"> = { id: newId("op"), kind: "hsl", bands: defaultHslBands() };
  layer.ops.push(op);
  project = next;
  return op;
}

function syncHslSliders(): void {
  const op = currentHsl();
  const band = op ? op.bands[hslBand] : defaultHslBands()[hslBand];
  for (const key of ["hue", "saturation", "luminance"] as const) {
    const input = hslEls.get(key);
    const out = hslOuts.get(key);
    if (input) input.value = String(band[key]);
    if (out) out.textContent = band[key].toFixed(2);
  }
}

/* ------------------------------------------------------------------ balance */

function currentBalance(): OpOf<"balance"> | null {
  if (!project) return null;
  const layer = activeLayer(project);
  return layer ? lastOp(layer, "balance") : null;
}

function ensureBalanceOp(): OpOf<"balance"> | null {
  if (!project) return null;
  const existing = currentBalance();
  if (existing) return existing;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return null;
  const op: OpOf<"balance"> = { id: newId("op"), kind: "balance", params: defaultBalance() };
  layer.ops.push(op);
  project = next;
  return op;
}

function syncBalanceSliders(): void {
  const op = currentBalance();
  const axis = op ? op.params[balanceRange] : defaultBalance()[balanceRange];
  for (const key of ["cr", "mg", "yb"] as const) {
    const input = balanceEls.get(key);
    const out = balanceOuts.get(key);
    if (input) input.value = String(axis[key]);
    if (out) out.textContent = axis[key].toFixed(2);
  }
  balPreserve.checked = op ? op.params.preserveLuminosity : false;
}

/* ---------------------------------------------------------------------- LUT */

function currentLut(): OpOf<"lut"> | null {
  if (!project) return null;
  const layer = activeLayer(project);
  return layer ? lastOp(layer, "lut") : null;
}

function syncLut(): void {
  const op = currentLut();
  lutStrengthWrap.hidden = !op;
  lutStrength.disabled = !op;
  lutRemoveBtn.disabled = !op;
  if (op) {
    const percent = Math.round(op.strength * 100);
    lutStrength.value = String(percent);
    lutStrengthOut.textContent = `${percent}%`;
    lutName.textContent = `${op.name} · ${op.size}${op.dimensionality === 3 ? "³" : ""} entries`;
  } else {
    lutName.textContent = "No LUT loaded — user-supplied .cube only.";
  }
}

/* ------------------------------------------------------------ filter looks */

interface FilterCard {
  id: string;
  name: string;
  recipe?: FilterRecipe;
  custom: boolean;
  el: HTMLDivElement;
  canvas: HTMLCanvasElement;
}

let filterCards: FilterCard[] = [];
let thumbSource: string | null = null;

function buildFilterCards(): void {
  filtersPanel.replaceChildren();
  filterCards = [];

  const defs: Array<{ id: string; name: string; recipe?: FilterRecipe; custom: boolean }> = [
    { id: "original", name: "Original", custom: false },
    ...FILTER_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      recipe: preset.recipe,
      custom: false,
    })),
    ...customPresets.map((preset) => ({
      id: `custom:${preset.id}`,
      name: preset.name,
      recipe: preset.recipe,
      custom: true,
    })),
  ];

  for (const def of defs) {
    const el = document.createElement("div");
    el.className = "filter-card";
    el.dataset.filter = def.id;

    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "filter-apply";
    apply.title = def.id === "original" ? "Remove the look" : `Apply ${def.name}`;

    const canvas = document.createElement("canvas");
    canvas.width = 112;
    canvas.height = 74;
    canvas.className = "filter-thumb";
    canvas.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.textContent = def.name;

    apply.append(canvas, label);
    apply.addEventListener("click", () => applyPreset(def.id));

    el.appendChild(apply);

    if (def.custom) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "filter-delete";
      remove.title = `Delete saved look “${def.name}”`;
      remove.setAttribute("aria-label", `Delete saved look ${def.name}`);
      remove.textContent = "×";
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        void deleteCustomPreset(def.id.replace("custom:", ""));
      });
      el.appendChild(remove);
    }

    filtersPanel.appendChild(el);
    filterCards.push({ ...def, el, canvas });
  }
}

function syncFilters(): void {
  const layer = project ? activeLayer(project) : null;
  const active = layer ? lastOp(layer, "filter") : null;

  filterIntensityWrap.hidden = !active;
  filterIntensity.disabled = !active;
  if (active) {
    const percent = Math.round(active.intensity * 100);
    filterIntensity.value = String(percent);
    filterIntensityOut.textContent = `${percent}%`;
  }

  for (const card of filterCards) {
    card.el.querySelector<HTMLButtonElement>(".filter-apply")!.disabled = !project;
    const selected =
      !!project && (active ? active.preset === card.id : card.id === "original");
    card.el.classList.toggle("selected", selected);
    card.el
      .querySelector<HTMLButtonElement>(".filter-apply")!
      .setAttribute("aria-pressed", String(selected));
  }
}

async function refreshFilterThumbs(force = false): Promise<void> {
  const layer = project ? activeLayer(project) : null;
  if (!layer) {
    thumbSource = null;
    for (const card of filterCards) {
      card.canvas.getContext("2d")?.clearRect(0, 0, card.canvas.width, card.canvas.height);
    }
    return;
  }
  if (!force && thumbSource === layer.source) return;

  try {
    const img = await loadImage(layer.source);
    thumbSource = layer.source;

    const w = 112;
    const h = 74;
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;

    const base = document.createElement("canvas");
    base.width = w;
    base.height = h;
    const bctx = base.getContext("2d", { willReadFrequently: true });
    if (!bctx) return;
    bctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    const basePixels = bctx.getImageData(0, 0, w, h);

    for (const card of filterCards) {
      card.canvas.width = w;
      card.canvas.height = h;
      const ctx = card.canvas.getContext("2d");
      if (!ctx) continue;

      if (card.id === "original") {
        ctx.putImageData(basePixels, 0, 0);
        continue;
      }
      const preview = new ImageData(new Uint8ClampedArray(basePixels.data), w, h);
      applyFilter(preview.data, w, h, card.id, 1, card.recipe);
      ctx.putImageData(preview, 0, 0);
    }
  } catch {
    // a broken source simply leaves the thumbnails blank
  }
}

function applyPreset(id: string): void {
  if (!project) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;

  const card = filterCards.find((item) => item.id === id);
  let index = -1;
  for (let i = layer.ops.length - 1; i >= 0; i -= 1) {
    if (layer.ops[i].kind === "filter") {
      index = i;
      break;
    }
  }

  if (id === "original") {
    if (index < 0) {
      toast("Already showing the original look", "info", "filter");
      return;
    }
    layer.ops.splice(index, 1);
    commit(next);
    toast("Look removed", "info", "filter");
    return;
  }

  const preset = getPreset(id);
  if (!preset && !card?.recipe) return;
  const name = preset?.name ?? card?.name ?? "Look";

  if (index >= 0) {
    const current = layer.ops[index];
    if (current.kind === "filter") {
      if (current.preset === id) {
        toast(`${name} is already applied`, "info", "filter");
        return;
      }
      current.preset = id;
      if (card?.recipe) current.recipe = structuredClone(card.recipe);
      else delete current.recipe;
    }
  } else {
    layer.ops.push({
      id: newId("op"),
      kind: "filter",
      preset: id,
      intensity: 1,
      ...(card?.recipe ? { recipe: structuredClone(card.recipe) } : {}),
    });
  }

  commit(next);
  toast(`Look applied · ${name}`, "info", "filter");
}

function setLiveFilterIntensity(amount: number): void {
  if (!project) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;
  const op = lastOp(layer, "filter");
  if (!op) return;
  op.intensity = amount;
  project = next;
  scheduleAutosave();
  scheduleLiveRender();
}

function captureRecipe(): FilterRecipe | null {
  if (!project) return null;
  const layer = activeLayer(project);
  if (!layer) return null;

  const recipe: FilterRecipe = {};
  const adjust = lastOp(layer, "adjust");
  const curves = lastOp(layer, "curves");
  const hsl = lastOp(layer, "hsl");
  const balance = lastOp(layer, "balance");

  if (adjust) recipe.adjust = { ...adjust.params };
  if (curves) recipe.curves = structuredClone(curves.channels);
  if (hsl) recipe.hsl = structuredClone(hsl.bands);
  if (balance) recipe.balance = structuredClone(balance.params);
  if (!recipe.adjust && !recipe.curves && !recipe.hsl && !recipe.balance) return null;
  return recipe;
}

function saveCurrentLook(): void {
  if (!project) {
    toast("Nothing to save yet", "warn");
    return;
  }
  const recipe = captureRecipe();
  if (!recipe) {
    toast("Adjust the colour first, then save the look", "warn");
    return;
  }

  const name = lookName.value.trim() || `Look ${customPresets.length + 1}`;
  const preset: CustomPreset = {
    id: newId("look"),
    name,
    recipe,
    createdAt: new Date().toISOString(),
  };
  customPresets = upsertPreset(customPresets, preset);
  const ok = storePresets(localStorage, customPresets);
  buildFilterCards();
  syncFilters();
  void refreshFilterThumbs(true);
  lookName.value = "";
  toast(ok ? `Look saved · ${name}` : "Look saved for this session only", ok ? "info" : "warn");
}

async function deleteCustomPreset(id: string): Promise<void> {
  const preset = customPresets.find((item) => item.id === id);
  if (!preset) return;
  const ok = await askConfirm({
    title: `Delete “${preset.name}”?`,
    consequences: [
      "The saved look is removed from this browser",
      "Images that already use it keep their pixels",
      "This cannot be undone",
    ],
    confirmLabel: "Delete look",
  });
  if (!ok) return;
  customPresets = customPresets.filter((item) => item.id !== id);
  storePresets(localStorage, customPresets);
  buildFilterCards();
  syncFilters();
  void refreshFilterThumbs(true);
  toast(`Look deleted · ${preset.name}`, "warn");
}

/* --------------------------------------------------------------------- crop */

function buildCropRatios(): void {
  for (const def of CROP_RATIOS) {
    const option = document.createElement("option");
    option.value = def.id;
    option.textContent = def.label;
    cropRatioSelect.appendChild(option);
  }
  cropRatioSelect.value = "free";
  cropRatio = null;
}

function exitCropMode(): void {
  cropMode = false;
  selection = null;
  dragOrigin = null;
  stage.classList.remove("cropping");
  cropToggle.classList.remove("active");
  cropCancel.disabled = true;
  cropApply.disabled = true;
  cropHint.hidden = true;
  cropRatioSelect.disabled = true;
  drawOverlay();
}

function pointerToImage(event: PointerEvent): { x: number; y: number } {
  const rect = overlay.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * overlay.width,
    y: ((event.clientY - rect.top) / rect.height) * overlay.height,
  };
}

function drawOverlay(): void {
  const ctx = overlay.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, overlay.width, overlay.height);

  const showGuide = project !== null && !cropMode && maskMode === "off" && (placingCenter || isEffectsTab());
  stage.classList.toggle("guides", showGuide && !placingCenter && currentDistortion() !== null);

  if (cropMode && selection) {
    ctx.fillStyle = "rgba(10, 12, 16, 0.55)";
    ctx.fillRect(0, 0, overlay.width, overlay.height);
    ctx.clearRect(selection.x, selection.y, selection.w, selection.h);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 3; i += 1) {
      const gx = selection.x + (selection.w * i) / 3;
      const gy = selection.y + (selection.h * i) / 3;
      ctx.beginPath();
      ctx.moveTo(gx, selection.y);
      ctx.lineTo(gx, selection.y + selection.h);
      ctx.moveTo(selection.x, gy);
      ctx.lineTo(selection.x + selection.w, gy);
      ctx.stroke();
    }

    ctx.strokeStyle = "#4f8cff";
    ctx.lineWidth = 2;
    ctx.strokeRect(selection.x + 1, selection.y + 1, selection.w - 2, selection.h - 2);
    return;
  }

  const distortion = currentDistortion();
  if (distortion && maskMode === "off") drawDistortionGuide(ctx, distortion.params);

  if (maskMode === "off" || !maskShow.checked || !project) return;
  const op = maskTargetOp(project);
  const alpha = rasterizeMask(op?.mask, overlay.width, overlay.height);
  if (!alpha) return;

  const image = ctx.createImageData(overlay.width, overlay.height);
  for (let i = 0, p = 0; i < image.data.length; i += 4, p += 1) {
    image.data[i] = 255;
    image.data[i + 1] = 72;
    image.data[i + 2] = 120;
    image.data[i + 3] = alpha[p] * 0.35;
  }
  ctx.putImageData(image, 0, 0);
}

/** Dashed circle + crosshair marking the local distortion area. */
function drawDistortionGuide(
  ctx: CanvasRenderingContext2D,
  params: DistortionParams,
): void {
  const cx = params.cx * overlay.width;
  const cy = params.cy * overlay.height;
  const radius = Math.max(6, params.radius * Math.min(overlay.width, overlay.height));

  ctx.save();
  ctx.setLineDash([7, 5]);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#4f8cff";
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(cx - 9, cy);
  ctx.lineTo(cx + 9, cy);
  ctx.moveTo(cx, cy - 9);
  ctx.lineTo(cx, cy + 9);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.restore();
}

function isEffectsTab(): boolean {
  return !effectsPanel.hidden;
}

function setPlacingCenter(on: boolean): void {
  placingCenter = on;
  distortPlaceBtn.setAttribute("aria-pressed", String(on));
  distortPlaceBtn.classList.toggle("active", on);
  stage.classList.toggle("placing", on);
  drawOverlay();
}

overlay.addEventListener("pointerdown", (event) => {
  if (placingCenter) {
    if (!project) return;
    const op = currentDistortion();
    if (!op) return;
    overlay.setPointerCapture(event.pointerId);
    distortDragging = true;
    moveDistortionCenter(event, op);
    return;
  }

  if (cropMode) {
    overlay.setPointerCapture(event.pointerId);
    dragOrigin = pointerToImage(event);
    selection = { x: dragOrigin.x, y: dragOrigin.y, w: 0, h: 0 };
    return;
  }

  if (maskMode === "off" || !project) return;
  const op = maskTargetOp(project);
  if (!op) {
    toast("Add a colour edit before masking", "warn");
    return;
  }

  overlay.setPointerCapture(event.pointerId);
  const point = pointerToImage(event);
  const normalized = {
    x: point.x / overlay.width,
    y: point.y / overlay.height,
  };

  if (maskMode === "brush") {
    const stroke: BrushStroke = {
      points: [normalized],
      radius: Number(maskSize.value) / 100,
      opacity: Number(maskOpacity.value) / 100,
      hardness: Number(maskHardness.value) / 100,
      erase: maskErase.checked,
    };
    if (!op.mask || op.mask.kind !== "brush") {
      op.mask = { kind: "brush", strokes: [], invert: false };
    }
    op.mask.strokes.push(stroke);
    activeStroke = stroke;
  } else {
    maskStart = normalized;
    applyGradientMask(normalized, normalized);
  }
  drawOverlay();
});

overlay.addEventListener("pointermove", (event) => {
  if (distortDragging) {
    const op = currentDistortion();
    if (op) moveDistortionCenter(event, op);
    return;
  }

  if (cropMode && dragOrigin) {
    selection = constrainSelection(
      dragOrigin,
      pointerToImage(event),
      cropRatio,
      overlay.width,
      overlay.height,
    );
    drawOverlay();
    return;
  }

  if (!project) return;
  const point = pointerToImage(event);
  const normalized = { x: point.x / overlay.width, y: point.y / overlay.height };

  if (activeStroke) {
    const last = activeStroke.points[activeStroke.points.length - 1];
    const minDist = 2 / Math.min(overlay.width, overlay.height);
    if (last && Math.hypot(normalized.x - last.x, normalized.y - last.y) < minDist) return;
    activeStroke.points.push(normalized);
    drawOverlay();
    return;
  }

  if (maskStart && (maskMode === "linear" || maskMode === "radial")) {
    applyGradientMask(maskStart, normalized);
    drawOverlay();
  }
});

overlay.addEventListener("pointerup", () => {
  if (distortDragging) {
    distortDragging = false;
    if (distortFrame) {
      cancelAnimationFrame(distortFrame);
      distortFrame = 0;
    }
    commitCurrent();
    setPlacingCenter(false);
    return;
  }

  if (cropMode) {
    dragOrigin = null;
    syncUi();
    return;
  }

  if (activeStroke) {
    activeStroke = null;
    commitCurrent();
  } else if (maskStart) {
    maskStart = null;
    commitCurrent();
  }
});

function moveDistortionCenter(event: PointerEvent, op: OpOf<"distortion">): void {
  const point = pointerToImage(event);
  op.params.cx = Math.min(1, Math.max(0, point.x / overlay.width));
  op.params.cy = Math.min(1, Math.max(0, point.y / overlay.height));
  drawOverlay();
  if (!distortFrame) {
    distortFrame = requestAnimationFrame(() => {
      distortFrame = 0;
      scheduleLiveRender();
    });
  }
}

function applyGradientMask(
  start: { x: number; y: number },
  end: { x: number; y: number },
): void {
  if (!project) return;
  const op = maskTargetOp(project);
  if (!op) return;

  if (maskMode === "linear") {
    op.mask = {
      kind: "linear",
      x1: start.x,
      y1: start.y,
      x2: end.x,
      y2: end.y,
      invert: false,
    };
  } else if (maskMode === "radial") {
    op.mask = {
      kind: "radial",
      cx: start.x,
      cy: start.y,
      rx: Math.max(0.02, Math.abs(end.x - start.x)),
      ry: Math.max(0.02, Math.abs(end.y - start.y)),
      invert: false,
    };
  }
}

function syncMaskTargets(): void {
  const layer = project ? activeLayer(project) : null;
  const maskables = layer ? layer.ops.filter(isMaskable) : [];
  const previous = maskTargetId;

  maskTargetSelect.replaceChildren();
  for (const op of maskables) {
    const option = document.createElement("option");
    option.value = op.id;
    option.textContent = opLabel(op);
    maskTargetSelect.appendChild(option);
  }

  if (maskables.length === 0) {
    maskTargetSelect.disabled = true;
    const option = document.createElement("option");
    option.textContent = "No editable colour ops yet";
    maskTargetSelect.appendChild(option);
    maskTargetId = null;
  } else {
    maskTargetSelect.disabled = !project;
    const stillThere = previous && maskables.some((op) => op.id === previous);
    maskTargetId = stillThere ? previous : maskables[maskables.length - 1].id;
    maskTargetSelect.value = maskTargetId;
  }

  maskInvertBtn.disabled = !project || !maskTargetOp(project)?.mask;
  maskClearBtn.disabled = !project || !maskTargetOp(project)?.mask;
}

/* --------------------------------------------------------------- interactions */

cropToggle.addEventListener("click", () => {
  if (!project) return;
  if (cropMode) {
    exitCropMode();
    return;
  }
  if (maskMode !== "off") {
    maskMode = "off";
    maskToolSelect.value = "off";
    stage.classList.remove("masking");
  }
  if (placingCenter) setPlacingCenter(false);
  cropMode = true;
  stage.classList.add("cropping");
  cropToggle.classList.add("active");
  cropCancel.disabled = false;
  cropRatioSelect.disabled = false;
  cropHint.hidden = false;
  selection = cropRatio ? centeredSelection(cropRatio, overlay.width, overlay.height) : null;
  drawOverlay();
  syncUi();
});

cropRatioSelect.addEventListener("change", () => {
  const def = CROP_RATIOS.find((r) => r.id === cropRatioSelect.value);
  cropRatio = def?.ratio ?? null;
  if (cropMode) {
    selection = cropRatio ? centeredSelection(cropRatio, overlay.width, overlay.height) : null;
    drawOverlay();
    syncUi();
  }
});

cropCancel.addEventListener("click", exitCropMode);

cropApply.addEventListener("click", () => {
  if (!project || !selection || !view.width || !view.height) return;
  const rect = {
    x: selection.x / view.width,
    y: selection.y / view.height,
    w: selection.w / view.width,
    h: selection.h / view.height,
  };
  exitCropMode();
  pushOp({ id: newId("op"), kind: "crop", rect });
  syncSliders();
  const ratioLabel = cropRatioSelect.options[cropRatioSelect.selectedIndex]?.textContent ?? "Free";
  toast(ratioLabel === "Free" ? "Crop applied" : `Crop applied · ${ratioLabel}`);
});

rotLBtn.addEventListener("click", () =>
  pushOp({ id: newId("op"), kind: "rotate", quarterTurns: 3 }),
);
rotRBtn.addEventListener("click", () =>
  pushOp({ id: newId("op"), kind: "rotate", quarterTurns: 1 }),
);
flipHBtn.addEventListener("click", () =>
  pushOp({ id: newId("op"), kind: "flip", axis: "horizontal" }),
);
flipVBtn.addEventListener("click", () =>
  pushOp({ id: newId("op"), kind: "flip", axis: "vertical" }),
);

resetBtn.addEventListener("click", () => {
  void (async () => {
    if (!project) return;
    const layer = activeLayer(project);
    const count = layer ? layer.ops.length : 0;
    if (count === 0) {
      toast("Nothing to reset — no edits yet");
      return;
    }

    const ok = await askConfirm({
      title: "Reset all edits?",
      consequences: [
        `${count} edit${count === 1 ? "" : "s"} will be removed`,
        "Masks and looks are removed with them",
        "The original image stays loaded",
        "This is undoable with Ctrl+Z",
      ],
      confirmLabel: "Reset edits",
    });
    if (!ok || !project) return;

    const next = structuredClone(project);
    const target = activeLayer(next);
    if (!target) return;
    target.ops = [];
    commit(next);
    syncSliders();
    syncHslSliders();
    syncBalanceSliders();
    toast("All edits cleared — Ctrl+Z to undo");
  })();
});

wobbleResetBtn.addEventListener("click", () => {
  void (async () => {
    if (!project) return;
    const layer = activeLayer(project);
    const hasWobble = layer?.ops.some((op) => op.kind === "wobble") ?? false;
    if (!hasWobble) {
      toast("No wobble to remove");
      return;
    }
    const ok = await askConfirm({
      title: "Remove the wobble effect?",
      consequences: [
        "Only the wobble edit is removed",
        "Other edits stay applied",
        "Undoable with Ctrl+Z",
      ],
      confirmLabel: "Remove wobble",
    });
    if (!ok || !project) return;

    const next = structuredClone(project);
    const target = activeLayer(next);
    if (!target) return;
    target.ops = target.ops.filter((op) => op.kind !== "wobble");
    commit(next);
    syncSliders();
    toast("Wobble removed");
  })();
});

distortKindSelect.addEventListener("change", () => {
  if (!project) return;
  const kind = distortKindSelect.value as DistortionKind;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;

  const existing = lastOp(layer, "distortion");
  const params = defaultDistortion(kind);
  if (existing) {
    existing.params = { ...params, cx: existing.params.cx, cy: existing.params.cy };
  } else {
    layer.ops.push({ id: newId("op"), kind: "distortion", params });
  }
  commit(next);
  syncSliders();
  const label = distortKindSelect.options[distortKindSelect.selectedIndex]?.textContent ?? kind;
  toast(`Local distortion · ${label}`, "info", "distortion");
});

distortPlaceBtn.addEventListener("click", () => {
  if (!project) return;
  if (placingCenter) {
    setPlacingCenter(false);
    return;
  }
  if (cropMode) exitCropMode();
  if (maskMode !== "off") {
    maskMode = "off";
    maskToolSelect.value = "off";
    stage.classList.remove("masking");
  }
  if (!currentDistortion()) {
    const next = structuredClone(project);
    const layer = activeLayer(next);
    if (!layer) return;
    const kind = distortKindSelect.value as DistortionKind;
    layer.ops.push({ id: newId("op"), kind: "distortion", params: defaultDistortion(kind) });
    commit(next);
    syncSliders();
  }
  setPlacingCenter(true);
  toast("Click the photo to place the distortion centre", "info", "distortion");
});

distortResetBtn.addEventListener("click", () => {
  void (async () => {
    if (!project) return;
    const layer = activeLayer(project);
    const hasDistortion = layer?.ops.some((op) => op.kind === "distortion") ?? false;
    if (!hasDistortion) {
      toast("No distortion to remove");
      return;
    }
    const ok = await askConfirm({
      title: "Remove the local distortion?",
      consequences: [
        "Only the distortion edit is removed",
        "Wobble and other edits stay applied",
        "Undoable with Ctrl+Z",
      ],
      confirmLabel: "Remove distortion",
    });
    if (!ok || !project) return;

    setPlacingCenter(false);
    const next = structuredClone(project);
    const target = activeLayer(next);
    if (!target) return;
    target.ops = target.ops.filter((op) => op.kind !== "distortion");
    commit(next);
    syncSliders();
    toast("Distortion removed");
  })();
});

/* ------------------------------------------------------------------ sliders */

filterIntensity.addEventListener("input", () => {
  if (!project) return;
  const percent = Number(filterIntensity.value);
  filterIntensityOut.textContent = `${Math.round(percent)}%`;
  setLiveFilterIntensity(percent / 100);
});

filterIntensity.addEventListener("change", () => commitCurrent());

lookSave.addEventListener("click", saveCurrentLook);
lookName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    saveCurrentLook();
  }
});

/* ------------------------------------------------------------------- curves */

curveChannels.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (target.tagName !== "BUTTON") return;
  const channel = target.dataset.channel as CurveChannel | undefined;
  if (!channel) return;
  curvesChannel = channel;
  syncCurveChannels();
  drawCurves();
});

curveResetBtn.addEventListener("click", () => {
  if (!project) return;
  const op = ensureCurvesOp();
  if (!op) return;
  op.channels[curvesChannel] = defaultCurves()[curvesChannel];
  commitCurrent();
  toast("Curve reset");
});

curveCanvas.addEventListener("pointerdown", curvePointerDown);
curveCanvas.addEventListener("pointermove", curvePointerMove);
curveCanvas.addEventListener("pointerup", curvePointerUp);
curveCanvas.addEventListener("pointercancel", curvePointerUp);
curveCanvas.addEventListener("dblclick", removeCurvePoint);

wheelCanvas.addEventListener("pointerdown", wheelPointerDown);
wheelCanvas.addEventListener("pointermove", wheelPointerMove);
wheelCanvas.addEventListener("pointerup", wheelPointerUp);
wheelCanvas.addEventListener("pointercancel", wheelPointerUp);

wheelCanvas.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (!project) return;
  event.preventDefault();
  const op = ensureWheelOp();
  if (!op) return;
  const step = event.key === "ArrowRight" ? 5 : -5;
  op.params.hue = (op.params.hue + step + 360) % 360;
  if (op.params.strength <= 0.0001) op.params.strength = 0.35;
  syncWheelControls();
  commitCurrent();
});

wheelStrength.addEventListener("input", () => {
  if (!project) return;
  const op = ensureWheelOp();
  if (!op) return;
  op.params.strength = Number(wheelStrength.value) / 100;
  syncWheelControls();
  scheduleAutosave();
  scheduleLiveRender();
});
wheelStrength.addEventListener("change", () => commitCurrent());

wheelResetBtn.addEventListener("click", () => {
  if (!project) return;
  const layer = activeLayer(project);
  if (!layer || !layer.ops.some((op) => op.kind === "wheel")) {
    toast("No colour wheel to reset", "warn");
    return;
  }
  const next = structuredClone(project);
  const target = activeLayer(next);
  if (!target) return;
  target.ops = target.ops.filter((op) => op.kind !== "wheel");
  commit(next);
  toast("Colour wheel reset");
});

/* ---------------------------------------------------------------------- HSL */

for (const key of ["hue", "saturation", "luminance"] as const) {
  const wrap = document.createElement("div");
  wrap.className = "slider";

  const label = document.createElement("label");
  label.htmlFor = `hsl-${key}`;
  label.textContent = key === "hue" ? "Hue" : key === "saturation" ? "Saturation" : "Luminance";

  const out = document.createElement("output");
  out.textContent = "0";
  label.appendChild(out);

  const input = document.createElement("input");
  input.type = "range";
  input.id = `hsl-${key}`;
  input.min = "-1";
  input.max = "1";
  input.step = "0.01";
  input.value = "0";

  input.addEventListener("input", () => {
    const value = Number(input.value);
    out.textContent = value.toFixed(2);
    if (!project) return;
    const op = ensureHslOp();
    if (!op) return;
    op.bands[hslBand][key] = value;
    scheduleAutosave();
    scheduleLiveRender();
  });
  input.addEventListener("change", () => commitCurrent());

  hslEls.set(key, input);
  hslOuts.set(key, out);
  wrap.append(label, input);
  hslSliders.appendChild(wrap);
}

for (const name of HSL_BANDS) {
  const option = document.createElement("option");
  option.value = name;
  option.textContent = name.charAt(0).toUpperCase() + name.slice(1);
  hslBandSelect.appendChild(option);
}
hslBandSelect.value = hslBand;
hslBandSelect.addEventListener("change", () => {
  hslBand = hslBandSelect.value as HslBandName;
  syncHslSliders();
  paintAllRanges();
});

/* ------------------------------------------------------------------ balance */

for (const key of ["cr", "mg", "yb"] as const) {
  const wrap = document.createElement("div");
  wrap.className = "slider";

  const label = document.createElement("label");
  label.htmlFor = `bal-${key}`;
  label.textContent =
    key === "cr" ? "Cyan ↔ Red" : key === "mg" ? "Magenta ↔ Green" : "Yellow ↔ Blue";

  const out = document.createElement("output");
  out.textContent = "0";
  label.appendChild(out);

  const input = document.createElement("input");
  input.type = "range";
  input.id = `bal-${key}`;
  input.min = "-1";
  input.max = "1";
  input.step = "0.01";
  input.value = "0";

  input.addEventListener("input", () => {
    const value = Number(input.value);
    out.textContent = value.toFixed(2);
    if (!project) return;
    const op = ensureBalanceOp();
    if (!op) return;
    op.params[balanceRange][key] = value;
    scheduleAutosave();
    scheduleLiveRender();
  });
  input.addEventListener("change", () => commitCurrent());

  balanceEls.set(key, input);
  balanceOuts.set(key, out);
  wrap.append(label, input);
  balanceSliders.appendChild(wrap);
}

balanceRangeSelect.addEventListener("change", () => {
  balanceRange = balanceRangeSelect.value as typeof balanceRange;
  syncBalanceSliders();
  paintAllRanges();
});

balPreserve.addEventListener("change", () => {
  if (!project) return;
  const op = ensureBalanceOp();
  if (!op) return;
  op.params.preserveLuminosity = balPreserve.checked;
  commitCurrent();
});

/* ---------------------------------------------------------------------- LUT */

async function importLutFile(file: File): Promise<void> {
  if (!project) {
    toast("Import an image first", "warn");
    return;
  }
  try {
    const parsed = parseCube(await file.text());
    const next = structuredClone(project);
    const layer = activeLayer(next);
    if (!layer) return;

    layer.ops = layer.ops.filter((op) => op.kind !== "lut");
    layer.ops.push({
      id: newId("op"),
      kind: "lut",
      name: parsed.title || file.name.replace(/\.cube$/i, ""),
      size: parsed.size,
      dimensionality: parsed.dimensionality,
      data: encodeLutData(parsed.data),
      strength: 1,
    });
    commit(next);
    toast(`LUT loaded · ${parsed.title}`);
  } catch (error) {
    toast(`LUT failed — ${error instanceof Error ? error.message : String(error)}`, "warn");
  }
}

lutImportBtn.addEventListener("click", () => lutFileInput.click());

lutFileInput.addEventListener("change", () => {
  const file = lutFileInput.files?.[0];
  if (file) void importLutFile(file);
  lutFileInput.value = "";
});

lutStrength.addEventListener("input", () => {
  if (!project) return;
  const percent = Number(lutStrength.value);
  lutStrengthOut.textContent = `${Math.round(percent)}%`;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;
  const op = lastOp(layer, "lut");
  if (!op) return;
  op.strength = percent / 100;
  project = next;
  scheduleAutosave();
  scheduleLiveRender();
});
lutStrength.addEventListener("change", () => commitCurrent());

lutRemoveBtn.addEventListener("click", () => {
  if (!project) return;
  const next = structuredClone(project);
  const layer = activeLayer(next);
  if (!layer) return;
  layer.ops = layer.ops.filter((op) => op.kind !== "lut");
  commit(next);
  toast("LUT removed");
});

/* --------------------------------------------------------------------- masks */

maskToolSelect.addEventListener("change", () => {
  maskMode = maskToolSelect.value as MaskMode;
  stage.classList.toggle("masking", maskMode !== "off" && project !== null);
  if (maskMode !== "off") {
    exitCropMode();
    syncMaskTargets();
    if (placingCenter) setPlacingCenter(false);
  }
  drawOverlay();
});

maskTargetSelect.addEventListener("change", () => {
  maskTargetId = maskTargetSelect.value || null;
  drawOverlay();
  syncMaskTargets();
});

maskSize.addEventListener("input", () => {
  maskSizeOut.textContent = `${maskSize.value}%`;
});
maskHardness.addEventListener("input", () => {
  maskHardnessOut.textContent = `${maskHardness.value}%`;
});
maskOpacity.addEventListener("input", () => {
  maskOpacityOut.textContent = `${maskOpacity.value}%`;
});
maskShow.addEventListener("change", drawOverlay);
maskErase.addEventListener("change", () => {
  if (!project) return;
  toast(maskErase.checked ? "Brush erases the mask" : "Brush adds to the mask", "info", "mask");
});

maskInvertBtn.addEventListener("click", () => {
  if (!project) return;
  const op = maskTargetOp(project);
  if (!op || !op.mask) {
    toast("Paint or drag a mask first", "warn");
    return;
  }
  op.mask.invert = !op.mask.invert;
  commitCurrent();
  toast(op.mask.invert ? "Mask inverted" : "Mask back to normal", "info", "mask");
});

maskClearBtn.addEventListener("click", () => {
  if (!project) return;
  const op = maskTargetOp(project);
  if (!op || !op.mask) {
    toast("No mask to clear", "warn");
    return;
  }
  delete op.mask;
  commitCurrent();
  toast("Mask cleared");
});

/* ------------------------------------------------------------------- filters */

undoBtn.addEventListener("click", () => {
  if (!history) return;
  const state = history.undo();
  if (!state) return;
  project = state;
  persist();
  void render();
  syncSliders();
  syncHslSliders();
  syncBalanceSliders();
  syncUi();
});

redoBtn.addEventListener("click", () => {
  if (!history) return;
  const state = history.redo();
  if (!state) return;
  project = state;
  persist();
  void render();
  syncSliders();
  syncHslSliders();
  syncBalanceSliders();
  syncUi();
});

$<HTMLButtonElement>("#import").addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) void openFile(file);
  fileInput.value = "";
});

removeBtn.addEventListener("click", () => {
  void (async () => {
    if (!project) return;
    const layer = activeLayer(project);
    const edits = layer ? layer.ops.length : 0;

    const ok = await askConfirm({
      title: "Remove this image?",
      consequences: [
        `“${project.name}” will be unloaded`,
        edits ? `${edits} edit${edits === 1 ? "" : "s"} will be discarded` : "There are no edits on it",
        "The autosave will be cleared, so a reload starts empty",
        "This cannot be undone",
      ],
      confirmLabel: "Remove image",
      extraLabel: "Save project first",
      onExtra: saveProject,
    });
    if (!ok) return;

    exitCropMode();
    maskMode = "off";
    maskToolSelect.value = "off";
    stage.classList.remove("masking");
    project = null;
    history = null;
    autosaveWarning = false;
    storageMode = "none";
    clearAutosave(localStorage);
    void clearStoredProject();
    renderSeq += 1;

    view.width = 300;
    view.height = 150;
    overlay.width = 300;
    overlay.height = 150;
    view.getContext("2d")?.clearRect(0, 0, view.width, view.height);
    empty.hidden = false;
    curveHistogram = null;
    thumbSource = null;
    syncSliders();
    syncHslSliders();
    syncBalanceSliders();
    syncUi();
    void refreshFilterThumbs(true);
    drawCurves();
    toast("Image removed · autosave cleared", "warn");
  })();
});

let dragDepth = 0;

function showDropzone(visible: boolean): void {
  dropzone.hidden = !visible;
  stage.classList.toggle("drop-target", visible);
}

window.addEventListener("dragenter", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  dragDepth += 1;
  showDropzone(true);
});

window.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
});

window.addEventListener("dragleave", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) showDropzone(false);
});

window.addEventListener("drop", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  dragDepth = 0;
  showDropzone(false);
  const file = event.dataTransfer.files?.[0];
  if (file) void openFile(file);
});

async function activateProject(next: Project, message: string): Promise<void> {
  project = next;
  history = new History(next);
  exitCropMode();
  maskMode = "off";
  maskToolSelect.value = "off";
  stage.classList.remove("masking");
  if (placingCenter) setPlacingCenter(false);
  persist();
  syncSliders();
  syncHslSliders();
  syncBalanceSliders();
  await render();
  syncUi();
  selectTab("adjust");
  void refreshFilterThumbs(true);
  toast(message);
}

async function openFile(file: File): Promise<void> {
  try {
    if (file.name.toLowerCase().endsWith(".cube")) {
      await importLutFile(file);
      return;
    }
    const isProject = file.name.toLowerCase().endsWith(".json") || file.type === "application/json";
    let next: Project;
    let message: string;
    if (isProject) {
      next = parseProject(await file.text());
      message = `Project opened · ${next.name}`;
    } else if (!file.type.startsWith("image/")) {
      throw new Error("Drop an image, a .photo.json project, or a .cube LUT");
    } else {
      const dataUrl = await readAsDataUrl(file);
      const img = await loadImage(dataUrl);
      next = createProject(
        dataUrl,
        img.naturalWidth,
        img.naturalHeight,
        file.name.replace(/\.[^.]+$/, ""),
      );
      message = `Imported · ${next.name}`;
    }
    await activateProject(next, message);
  } catch (error) {
    status.textContent = `Could not import file: ${error instanceof Error ? error.message : String(error)}`;
    toast("Import failed — see the status line", "warn");
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

function saveProject(): boolean {
  if (!project) return false;
  const filename = `${project.name || "project"}.photo.json`;
  const blob = new Blob([serializeProject(project)], { type: "application/json" });
  download(blob, filename);
  toast(`Project saved · ${filename}`);
  return true;
}

saveBtn.addEventListener("click", () => {
  if (!saveProject()) toast("Nothing to save yet", "warn");
});

/* -------------------------------------------------------------------- export */

interface ExportTarget {
  label: string;
  width: number;
  height: number;
}

interface ExportFormat {
  type: string;
  label: string;
  ext: string;
  quality?: number;
}

let exportTargets: ExportTarget[] = [];

function currentExportFormat(): ExportFormat {
  const value = exportFormatInputs.find((input) => input.checked)?.value ?? "image/png";
  return value === "image/jpeg"
    ? { type: "image/jpeg", label: "JPEG", ext: "jpg", quality: 0.92 }
    : { type: "image/png", label: "PNG", ext: "png" };
}

function buildExportTargets(width: number, height: number): void {
  const targets: ExportTarget[] = [];
  const seen = new Set<string>();

  for (const scale of [1, 0.75, 0.5, 0.25]) {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const key = `${w}x${h}`;
    if (seen.has(key)) continue;
    if (scale !== 1 && (w < 16 || h < 16)) continue;
    seen.add(key);
    targets.push({
      label: scale === 1 ? "Original" : `${Math.round(scale * 100)}%`,
      width: w,
      height: h,
    });
  }

  exportTargets = targets;
  exportSize.replaceChildren(
    ...targets.map((target, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `${target.label} · ${target.width} × ${target.height} px`;
      return option;
    }),
  );
  exportSize.value = "0";
}

function updateExportMeta(): void {
  const target = exportTargets[Number(exportSize.value)];
  if (!target) return;
  exportMeta.textContent = `${target.width} × ${target.height} px · ${currentExportFormat().label}`;
}

function openExportDialog(): void {
  if (!project) {
    toast("Nothing to export yet", "warn");
    return;
  }
  outputDims = computeOutputDims();
  buildExportTargets(outputDims.width, outputDims.height);
  updateExportMeta();
  exportDialog.returnValue = "cancel";
  exportDialog.showModal();
}

async function runExport(): Promise<void> {
  const target = exportTargets[Number(exportSize.value)];
  if (!project || !target) return;
  const format = currentExportFormat();
  const name = project.name || "export";

  exportOk.disabled = true;
  try {
    const rendered = await renderProject(project);
    if (!rendered) throw new Error("nothing to render");

    let output = rendered;
    if (rendered.width !== target.width || rendered.height !== target.height) {
      output = document.createElement("canvas");
      output.width = target.width;
      output.height = target.height;
      const ctx = output.getContext("2d");
      if (!ctx) throw new Error("could not create the export canvas");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(rendered, 0, 0, target.width, target.height);
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      output.toBlob(resolve, format.type, format.quality),
    );
    if (!blob) throw new Error("the browser could not encode the file");

    download(blob, `${name}.${format.ext}`);
    toast(`Exported ${format.label} · ${target.width} × ${target.height}`);
    exportDialog.close("ok");
  } catch (error) {
    toast(`Export failed — ${error instanceof Error ? error.message : String(error)}`, "warn");
  } finally {
    exportOk.disabled = false;
  }
}

exportBtn.addEventListener("click", openExportDialog);
exportOk.addEventListener("click", () => void runExport());
exportSize.addEventListener("change", updateExportMeta);
for (const input of exportFormatInputs) input.addEventListener("change", updateExportMeta);

function download(blob: Blob, filename: string): void {
  downloadBlob(blob, filename);
}

/* ------------------------------------------------------- document camera */

menuScanBtn.addEventListener("click", () => {
  projectMenu.open = false;
  cameraScanBtn.click();
});

cameraScanBtn.addEventListener("click", () => {
  openCameraScan((scan) => {
    const created = createProject(scan.dataUrl, scan.width, scan.height, scan.name);
    const message = scan.detected
      ? `Document scanned · ${scan.width} × ${scan.height} px`
      : "Photo added · no page edges found";
    void activateProject(created, message).catch((error) => {
      const text = error instanceof Error ? error.message : String(error);
      toast(`Could not open the scan — ${text}`, "warn");
    });
  });
});

/* ------------------------------------------------------- before / after */

compareOpenBtn.addEventListener("click", () => {
  if (!project) {
    toast("Nothing to compare yet", "warn");
    return;
  }
  const source = project;
  void import("./compare")
    .then((module) => module.openCompare(source, toast))
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      toast(`Could not open before / after — ${message}`, "warn");
    });
});

/* ------------------------------------------------------------------ theme */

const themeSlider = setupThemeSlider(themeToggle, (choice, announce) => {
  saveTheme(localStorage, choice);
  setTheme(choice, announce);
});

function setTheme(choice: ThemeChoice, announce = false): void {
  themeChoice = choice;
  const resolved = applyTheme(choice);
  themeSlider.sync(choice, resolved);
  const label = choice === "system" ? `System (${resolved})` : resolved === "light" ? "Light" : "Dark";
  if (announce) toast(`Theme · ${label}`, "info", "theme");
}

/* -------------------------------------------------------------- shortcuts */

window.addEventListener("keydown", (event) => {
  if (cameraDialog.open) return;
  const mod = event.ctrlKey || event.metaKey;
  const target = event.target as HTMLElement | null;
  const typing =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target?.isContentEditable ?? false);

  if (mod) {
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      undoBtn.click();
    } else if ((key === "z" && event.shiftKey) || key === "y") {
      event.preventDefault();
      redoBtn.click();
    } else if (key === "o") {
      event.preventDefault();
      fileInput.click();
    } else if (key === "s") {
      event.preventDefault();
      saveProject();
    }
    return;
  }

  if (typing) return;

  if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
    event.preventDefault();
    openShortcuts();
  } else if (
    event.key === "Escape" &&
    !confirmDialog.open &&
    !shortcutsDialog.open &&
    !exportDialog.open
  ) {
    if (cropMode) {
      exitCropMode();
      toast("Crop cancelled");
    } else if (placingCenter) {
      setPlacingCenter(false);
      toast("Centre placement cancelled");
    } else if (maskMode !== "off") {
      maskMode = "off";
      maskToolSelect.value = "off";
      stage.classList.remove("masking");
      drawOverlay();
      toast("Mask tool off");
    }
  }
});

emptyImport.addEventListener("click", () => fileInput.click());
shortcutsBtn.addEventListener("click", openShortcuts);

/* ------------------------------------------------------------ offline shell */

let offlineReady = false;

function paintOfflineBadge(): void {
  if (!offlineReady) return;
  const online = navigator.onLine;
  offlineBadge.hidden = false;
  offlineBadge.classList.toggle("offline", !online);
  offlineBadge.textContent = online ? "Offline ready" : "Offline · cached";
  offlineBadge.title = online
    ? "This page and its assets are cached; it can reopen without a network."
    : "Serving the cached app. Your edits stay in this browser.";
}

function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;

  window.addEventListener("online", paintOfflineBadge);
  window.addEventListener("offline", paintOfflineBadge);

  // On a reload while offline the browser still hands the document to the
  // existing worker; show that state before a (necessarily failing) update.
  if (navigator.serviceWorker.controller) {
    offlineReady = true;
    paintOfflineBadge();
  }

  const script = import.meta.env.DEV ? "/sw.js?mode=dev" : "/sw.js";
  void navigator.serviceWorker
    .register(script)
    .then(async () => {
      const registration = await navigator.serviceWorker.ready;
      offlineReady = true;
      paintOfflineBadge();

      // A worker cannot observe requests made before it took control, so the
      // page hands it everything that produced this first paint. Warm the
      // enhance worker first so its script is in that list too.
      await warmEnhanceWorker();
      const urls = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(window.location.origin))
        .concat([`${window.location.origin}/`, `${window.location.origin}/index.html`]);
      registration.active?.postMessage({ type: "CACHE_URLS", urls });
    })
    .catch(() => {
      if (navigator.serviceWorker.controller) {
        offlineReady = true;
        paintOfflineBadge();
        return;
      }
      offlineReady = false;
      offlineBadge.hidden = true;
    });
}

/* ------------------------------------------------------------------- startup */

themeChoice = loadTheme(localStorage);
setTheme(themeChoice);
watchSystemTheme(
  () => themeChoice,
  (resolved) => {
    themeSlider.sync("system", resolved);
    toast(`Theme · System (${resolved})`, "info", "theme");
  },
);

customPresets = loadPresets(localStorage);
curveHistogram = null;

buildSliders();
buildCropRatios();
buildFilterCards();
syncCurveChannels();
drawCurves();
for (const panel of document.querySelectorAll<HTMLElement>(".panel > section")) {
  setupAccordions(panel);
}
setupProjectMenu();

const restoredStartup = restoreProject();
void restoredStartup.then((restored) => {
  if (restored) {
    project = restored.project;
    storageMode = restored.source;
    history = new History(restored.project);
    syncSliders();
    syncHslSliders();
    syncBalanceSliders();
    void render().then(() => {
      syncUi();
      void refreshFilterThumbs(true);
    });
  } else {
    syncSliders();
    syncHslSliders();
    syncBalanceSliders();
    syncUi();
  }
  // Lets automated checks and the shell know the restore pass has finished.
  document.documentElement.dataset.appReady = "true";
});

void refreshModels();
registerServiceWorker();
