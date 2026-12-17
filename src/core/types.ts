export interface AdjustmentParams {
  /** Exposure in EV, -2..2 */
  exposure: number;
  /** -0.5..0.5 */
  contrast: number;
  /** -1..1 */
  saturation: number;
  /** -1..1, lifts muted colours more than saturated ones */
  vibrance: number;
  /** -1..1, positive warms (R up / B down) */
  temperature: number;
  /** -1..1, positive pushes magenta, negative pushes green */
  tint: number;
  /** -1..1, recovers/boosts upper tones */
  highlights: number;
  /** -1..1, recovers/boosts lower tones */
  shadows: number;
  /** -1..1, white-point trim */
  whites: number;
  /** -1..1, black-point trim */
  blacks: number;
  /** -1..1, local midtone contrast */
  clarity: number;
  /** 0..1 unsharp amount */
  sharpness: number;
  /** 0..1 film grain amount */
  grain: number;
  /** -1..1, negative darkens corners */
  vignette: number;
}

export const DEFAULT_ADJUSTMENTS: AdjustmentParams = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  vibrance: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  clarity: 0,
  sharpness: 0,
  grain: 0,
  vignette: 0,
};

export interface WobbleParams {
  /** 0..0.25, relative to the shorter side */
  amplitude: number;
  /** cycles across the image, 0.1..20 */
  frequency: number;
}

export const DEFAULT_WOBBLE: WobbleParams = {
  amplitude: 0.03,
  frequency: 4,
};

/* --- local geometric distortion --- */

export type DistortionKind = "swirl" | "bulge" | "ripple";

export interface DistortionParams {
  kind: DistortionKind;
  /** Centre of the effect, normalized 0..1 across the image. */
  cx: number;
  cy: number;
  /** 0.02..1, radius relative to the shorter image side. */
  radius: number;
  /** -1..1; the sign flips the direction (twist, bulge ↔ pinch, wave phase). */
  strength: number;
  /** Waves inside the circle for the ripple effect, 0.5..24. */
  frequency: number;
  /** 0..1, softer edge as it approaches 1. */
  falloff: number;
}

/** Sensible starting values, tuned per effect. */
export function defaultDistortion(kind: DistortionKind): DistortionParams {
  switch (kind) {
    case "bulge":
      return { kind, cx: 0.5, cy: 0.5, radius: 0.4, strength: 0.5, frequency: 4, falloff: 0.65 };
    case "ripple":
      return { kind, cx: 0.5, cy: 0.5, radius: 0.5, strength: 0.35, frequency: 4, falloff: 0.5 };
    case "swirl":
    default:
      return { kind: "swirl", cx: 0.5, cy: 0.5, radius: 0.35, strength: 0.55, frequency: 4, falloff: 0.55 };
  }
}

export const DEFAULT_DISTORTION: DistortionParams = defaultDistortion("swirl");

/* --- local enhancement (worker-friendly) --- */

export interface EnhanceParams {
  /** 0..1 overall strength; 0 is a true no-op. */
  strength: number;
  /** 0..1 opens up shadows (negative closes them). */
  shadows: number;
  /** 0..1 recovers highlights; negative boosts them. */
  highlights: number;
  /** -1..1 colour lift, weighted towards muted pixels. */
  vibrance: number;
}

export const DEFAULT_ENHANCE: EnhanceParams = {
  strength: 0.6,
  shadows: 0.35,
  highlights: -0.25,
  vibrance: 0.3,
};

export interface CropRect {
  /** Normalized 0..1 relative to the current (post-transform) image */
  x: number;
  y: number;
  w: number;
  h: number;
}

/* --- curves --- */

export type CurveChannel = "rgb" | "r" | "g" | "b";

export interface CurvePoint {
  /** 0..1 input */
  x: number;
  /** 0..1 output */
  y: number;
}

export type CurveChannels = Record<CurveChannel, CurvePoint[]>;

/** Identity curve for every channel, freshly allocated. */
export function defaultCurves(): CurveChannels {
  return {
    rgb: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    r: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    g: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    b: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  };
}

/* --- HSL mixer --- */

export const HSL_BANDS = [
  "red",
  "orange",
  "yellow",
  "green",
  "aqua",
  "blue",
  "purple",
  "magenta",
] as const;

export type HslBandName = (typeof HSL_BANDS)[number];

export interface HslBand {
  /** -1..1 hue rotation within the band */
  hue: number;
  /** -1..1 */
  saturation: number;
  /** -1..1 */
  luminance: number;
}

export type HslBands = Record<HslBandName, HslBand>;

export function defaultHslBands(): HslBands {
  const bands = {} as HslBands;
  for (const name of HSL_BANDS) bands[name] = { hue: 0, saturation: 0, luminance: 0 };
  return bands;
}

/* --- colour wheel --- */

export interface WheelParams {
  /** Target hue in degrees, 0..360. */
  hue: number;
  /** 0..1; zero leaves every pixel untouched. */
  strength: number;
}

export const DEFAULT_WHEEL: WheelParams = { hue: 30, strength: 0 };

/* --- colour balance --- */

export interface BalanceAxis {
  /** cyan (-) ↔ red (+) */
  cr: number;
  /** magenta (-) ↔ green (+) */
  mg: number;
  /** yellow (-) ↔ blue (+) */
  yb: number;
}

export interface BalanceParams {
  shadows: BalanceAxis;
  midtones: BalanceAxis;
  highlights: BalanceAxis;
  preserveLuminosity: boolean;
}

export function defaultBalance(): BalanceParams {
  return {
    shadows: { cr: 0, mg: 0, yb: 0 },
    midtones: { cr: 0, mg: 0, yb: 0 },
    highlights: { cr: 0, mg: 0, yb: 0 },
    preserveLuminosity: false,
  };
}

/* --- masks --- */

export interface BrushPoint {
  /** 0..1 across the image */
  x: number;
  y: number;
}

export interface BrushStroke {
  points: BrushPoint[];
  /** 0..0.5, relative to the shorter image side */
  radius: number;
  /** 0..1 */
  opacity: number;
  /** 0..1, higher = harder edge */
  hardness: number;
  erase: boolean;
}

export type Mask =
  | { kind: "linear"; x1: number; y1: number; x2: number; y2: number; invert: boolean }
  | { kind: "radial"; cx: number; cy: number; rx: number; ry: number; invert: boolean }
  | { kind: "brush"; strokes: BrushStroke[]; invert: boolean };

/** Any colour op may carry a mask; 1 = full effect, 0 = untouched. */
export interface MaskedOp {
  mask?: Mask;
}

/* --- preset recipes --- */

export interface FilterRecipe {
  adjust?: Partial<AdjustmentParams>;
  curves?: Partial<CurveChannels>;
  hsl?: Partial<HslBands>;
  balance?: Partial<BalanceParams>;
}

/* --- ops --- */

export type Op =
  | ({ id: string; kind: "adjust"; params: AdjustmentParams } & MaskedOp)
  | ({ id: string; kind: "curves"; channels: CurveChannels } & MaskedOp)
  | ({ id: string; kind: "hsl"; bands: HslBands } & MaskedOp)
  | ({ id: string; kind: "balance"; params: BalanceParams } & MaskedOp)
  | ({ id: string; kind: "wheel"; params: WheelParams } & MaskedOp)
  | ({
      id: string;
      kind: "lut";
      name: string;
      size: number;
      dimensionality: 1 | 3;
      /** base64 of RGB bytes, red fastest for 3D */
      data: string;
      strength: number;
    } & MaskedOp)
  | { id: string; kind: "rotate"; quarterTurns: 1 | 2 | 3 }
  | { id: string; kind: "flip"; axis: "horizontal" | "vertical" }
  | { id: string; kind: "wobble"; params: WobbleParams }
  | { id: string; kind: "distortion"; params: DistortionParams }
  | { id: string; kind: "enhance"; params: EnhanceParams }
  | ({ id: string; kind: "filter"; preset: string; intensity: number; recipe?: FilterRecipe } & MaskedOp)
  | { id: string; kind: "crop"; rect: CropRect };

export type MaskableKind = "adjust" | "curves" | "hsl" | "balance" | "wheel" | "lut" | "filter";

export type MaskableOp = Extract<Op, { kind: MaskableKind }>;

export function isMaskable(op: Op): op is MaskableOp {
  return (
    op.kind === "adjust" ||
    op.kind === "curves" ||
    op.kind === "hsl" ||
    op.kind === "balance" ||
    op.kind === "wheel" ||
    op.kind === "lut" ||
    op.kind === "filter"
  );
}

export interface Layer {
  id: string;
  name: string;
  /** data: URL of the source bitmap */
  source: string;
  visible: boolean;
  opacity: number;
  ops: Op[];
}

export interface Project {
  version: 1;
  name: string;
  layers: Layer[];
  activeLayerId: string | null;
  width: number;
  height: number;
  updatedAt: string;
}

let counter = 0;
export function newId(prefix = "id"): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}`;
}
