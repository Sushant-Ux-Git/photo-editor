import { applyAdjustments } from "./adjust";
import { applyBalance } from "./balance";
import { applyCurves } from "./curves";
import { applyHsl } from "./hsl";
import {
  DEFAULT_ADJUSTMENTS,
  defaultBalance,
  defaultCurves,
  defaultHslBands,
  type FilterRecipe,
} from "./types";

export interface FilterPreset {
  id: string;
  name: string;
  /** Colour transform baked into the look */
  adjust: AdjustmentParamsLike;
  /** Warm light-leak strength from the top-right corner, 0..1 */
  flare: number;
  /** Optional richer recipe (curves / HSL) applied after the basic adjust */
  recipe?: FilterRecipe;
}

type AdjustmentParamsLike = typeof DEFAULT_ADJUSTMENTS;

const base = DEFAULT_ADJUSTMENTS;

/**
 * Built-in looks authored for this project. They are plain recipes on top of
 * the existing adjustment ops, so no third-party LUTs or assets are involved.
 */
export const FILTER_PRESETS: readonly FilterPreset[] = [
  {
    id: "bright",
    name: "Bright",
    adjust: { ...base, exposure: 0.45, contrast: 0.05, saturation: 0.06 },
    flare: 0,
  },
  {
    id: "vivid",
    name: "Vivid",
    adjust: { ...base, exposure: 0.05, contrast: 0.14, saturation: 0.55, vibrance: 0.2 },
    flare: 0,
  },
  {
    id: "solar",
    name: "Solar Flare",
    adjust: { ...base, exposure: 0.12, contrast: 0.1, saturation: 0.22, temperature: 0.3 },
    flare: 0.55,
  },
  {
    id: "golden",
    name: "Golden",
    adjust: { ...base, exposure: 0.06, saturation: 0.12, temperature: 0.4 },
    flare: 0,
  },
  {
    id: "cool",
    name: "Cool",
    adjust: { ...base, contrast: 0.05, saturation: 0.05, temperature: -0.4 },
    flare: 0,
  },
  {
    id: "mono",
    name: "Mono",
    adjust: { ...base, saturation: -1, contrast: 0.18 },
    flare: 0,
  },
  {
    id: "fade",
    name: "Fade",
    adjust: { ...base, exposure: 0.12, contrast: -0.25, saturation: -0.2 },
    flare: 0,
  },
  {
    id: "dramatic",
    name: "Dramatic",
    adjust: { ...base, exposure: -0.05, contrast: 0.32, saturation: -0.08, clarity: 0.3 },
    flare: 0,
  },
  {
    id: "neon",
    name: "Neon",
    adjust: { ...base, contrast: 0.12, saturation: 0.3, vibrance: 0.35, tint: 0.12 },
    flare: 0,
    recipe: {
      hsl: {
        blue: { hue: 0.2, saturation: 0.5, luminance: -0.1 },
        magenta: { hue: -0.1, saturation: 0.5, luminance: 0.1 },
      },
    },
  },
  {
    id: "moody",
    name: "Moody",
    adjust: { ...base, exposure: -0.12, contrast: 0.15, saturation: -0.3, vignette: 0.45 },
    flare: 0,
    recipe: {
      curves: {
        rgb: [
          { x: 0, y: 0.06 },
          { x: 0.35, y: 0.3 },
          { x: 1, y: 0.94 },
        ],
      },
    },
  },
];

export function getPreset(id: string): FilterPreset | null {
  return FILTER_PRESETS.find((preset) => preset.id === id) ?? null;
}

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

/**
 * Applies a look in place. Intensity blends the look with the original pixels,
 * so 0 is a no-op and 1 is the full recipe.
 */
export function applyFilter(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  presetId: string,
  intensity: number,
  recipeOverride?: FilterRecipe,
): void {
  const preset = getPreset(presetId);
  const recipe = recipeOverride ?? preset?.recipe;
  const adjust = preset?.adjust ?? mergeAdjust(recipeOverride?.adjust);
  const flare = preset?.flare ?? 0;
  const amount = clamp(intensity, 0, 1);
  if (amount <= 0) return;
  if (!preset && !recipeOverride) return;

  const original = new Uint8ClampedArray(pixels);
  applyAdjustments(pixels, adjust, width, height);

  if (recipe?.curves) {
    const curves = defaultCurves();
    for (const [channel, points] of Object.entries(recipe.curves)) {
      if (points) curves[channel as keyof typeof curves] = points;
    }
    applyCurves(pixels, curves);
  }
  if (recipe?.hsl) {
    const bands = defaultHslBands();
    for (const [name, band] of Object.entries(recipe.hsl)) {
      if (!band) continue;
      bands[name as keyof typeof bands] = { ...bands[name as keyof typeof bands], ...band };
    }
    applyHsl(pixels, bands);
  }
  if (recipe?.balance) {
    const base = defaultBalance();
    const partial = recipe.balance;
    applyBalance(pixels, {
      shadows: { ...base.shadows, ...partial.shadows },
      midtones: { ...base.midtones, ...partial.midtones },
      highlights: { ...base.highlights, ...partial.highlights },
      preserveLuminosity: partial.preserveLuminosity ?? base.preserveLuminosity,
    });
  }

  if (flare > 0) addFlare(pixels, width, height, flare);

  if (amount < 1) {
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        pixels[i + c] = original[i + c] + (pixels[i + c] - original[i + c]) * amount;
      }
    }
  }
}

function mergeAdjust(partial?: Partial<typeof DEFAULT_ADJUSTMENTS>): typeof DEFAULT_ADJUSTMENTS {
  return { ...DEFAULT_ADJUSTMENTS, ...partial };
}

/** Warm glow falling off from the top-right corner. */
function addFlare(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number,
): void {
  const cx = width * 0.85;
  const cy = height * 0.12;
  const radius = Math.max(width, height) * 0.95;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy) / radius;
      if (d >= 1) continue;

      const glow = (1 - d) * (1 - d) * strength;
      const i = (y * width + x) * 4;
      pixels[i] = pixels[i] + (255 - pixels[i]) * glow * 0.9;
      pixels[i + 1] = pixels[i + 1] + (205 - pixels[i + 1]) * glow * 0.55;
      pixels[i + 2] = pixels[i + 2] + (150 - pixels[i + 2]) * glow * 0.35;
    }
  }
}
