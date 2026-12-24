import type { AdjustmentParams, EnhanceParams } from "./types";

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

const round = (value: number, decimals = 2): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const roundTo = (value: number, step: number): number =>
  Math.round(value / step) * step;

/**
 * Image statistics sampled from an RGBA buffer. Values are normalized to 0..1
 * unless noted. `warmCast` is positive when neutral pixels read red/warm
 * (red > blue); `tintCast` is positive when neutral pixels read green.
 */
export interface ImageStats {
  samples: number;
  meanLuma: number;
  p05: number;
  p50: number;
  p95: number;
  /** p95 - p05: how much of the tonal range the photo actually uses. */
  contrast: number;
  /** Fraction of samples below 5% luma. */
  shadowClip: number;
  /** Fraction of samples above 95.5% luma. */
  highlightClip: number;
  /** Mean HSV-style saturation. */
  meanSaturation: number;
  warmCast: number;
  tintCast: number;
  /** Share of samples used for the white-balance estimate. */
  neutralShare: number;
  hasNeutralReference: boolean;
}

export interface AdjustSuggestion {
  type: "adjust";
  /** Deltas to add to the current adjustment parameters. */
  changes: Partial<AdjustmentParams>;
}

export interface EnhanceSuggestionApply {
  type: "enhance";
  params: EnhanceParams;
}

export interface EnhanceSuggestion {
  id: string;
  label: string;
  detail: string;
  score: number;
  apply: AdjustSuggestion | EnhanceSuggestionApply;
}

const ADJUST_LIMITS: Record<keyof AdjustmentParams, [number, number]> = {
  exposure: [-2, 2],
  contrast: [-0.5, 0.5],
  saturation: [-1, 1],
  vibrance: [-1, 1],
  temperature: [-1, 1],
  tint: [-1, 1],
  highlights: [-1, 1],
  shadows: [-1, 1],
  whites: [-1, 1],
  blacks: [-1, 1],
  clarity: [-1, 1],
  sharpness: [0, 1],
  grain: [0, 1],
  vignette: [-1, 1],
};

/** Adds suggestion deltas to existing adjustment values and clamps to sliders. */
export function mergeAdjustmentSuggestion(
  current: AdjustmentParams,
  changes: Partial<AdjustmentParams>,
): AdjustmentParams {
  const next = { ...current };
  for (const key of Object.keys(changes) as Array<keyof AdjustmentParams>) {
    const delta = changes[key];
    if (typeof delta !== "number" || !Number.isFinite(delta)) continue;
    const [min, max] = ADJUST_LIMITS[key];
    next[key] = round(clamp(current[key] + delta, min, max), 2);
  }
  return next;
}

/**
 * Pure, dependency-free histogram/colour analysis. Scans at most `maxSamples`
 * evenly spaced pixels so low-end phones get suggestions in a few milliseconds.
 */
export function analyzePixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  maxSamples = 16000,
): ImageStats | null {
  const total = width * height;
  if (!Number.isFinite(total) || total <= 0 || pixels.length < total * 4) return null;

  const BINS = 64;
  const histogram = new Uint32Array(BINS);
  const buckets = [
    { maxSat: 0.1, r: 0, g: 0, b: 0, n: 0 },
    { maxSat: 0.22, r: 0, g: 0, b: 0, n: 0 },
    { maxSat: 0.36, r: 0, g: 0, b: 0, n: 0 },
  ];

  const step = Math.max(1, Math.floor(total / Math.max(1, maxSamples)));
  const start = Math.floor(step / 2);
  let samples = 0;
  let sumLuma = 0;
  let sumSaturation = 0;
  let shadowClip = 0;
  let highlightClip = 0;

  for (let p = start; p < total; p += step) {
    const i = p * 4;
    if (pixels[i + 3] < 8) continue;
    const r = pixels[i] / 255;
    const g = pixels[i + 1] / 255;
    const b = pixels[i + 2] / 255;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const high = Math.max(r, g, b);
    const low = Math.min(r, g, b);
    const sat = high > 0.001 ? (high - low) / high : 0;

    samples += 1;
    sumLuma += l;
    sumSaturation += sat;
    if (l < 0.05) shadowClip += 1;
    if (l > 0.955) highlightClip += 1;
    histogram[Math.min(BINS - 1, Math.floor(l * BINS))] += 1;

    for (const bucket of buckets) {
      if (sat <= bucket.maxSat) {
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
        bucket.n += 1;
      }
    }
  }

  if (samples === 0) return null;

  const meanLuma = sumLuma / samples;
  const meanSaturation = sumSaturation / samples;
  const percentile = (fraction: number): number => {
    const target = fraction * samples;
    let cumulative = 0;
    for (let bin = 0; bin < BINS; bin += 1) {
      const count = histogram[bin];
      const next = cumulative + count;
      if (next >= target) {
        const within = count > 0 ? (target - cumulative) / count : 0;
        return clamp((bin + within) / BINS, 0, 1);
      }
      cumulative = next;
    }
    return 1;
  };

  // Prefer the tightest near-neutral set with enough samples; if the photo has
  // no usable near-neutral reference, skip white-balance advice.
  let chosen: (typeof buckets)[number] | null = null;
  for (const bucket of buckets) {
    if (bucket.n >= Math.max(1, Math.ceil(samples * 0.06))) {
      chosen = bucket;
      break;
    }
  }

  let warmCast = 0;
  let tintCast = 0;
  let neutralShare = 0;
  if (chosen) {
    neutralShare = chosen.n / samples;
    const mr = chosen.r / chosen.n;
    const mg = chosen.g / chosen.n;
    const mb = chosen.b / chosen.n;
    warmCast = Math.log((mr + 0.02) / (mb + 0.02));
    tintCast = Math.log((mg + 0.02) / Math.sqrt((mr + 0.02) * (mb + 0.02)));
  }

  const p05 = percentile(0.05);
  const p50 = percentile(0.5);
  const p95 = percentile(0.95);

  return {
    samples,
    meanLuma,
    p05,
    p50,
    p95,
    contrast: p95 - p05,
    shadowClip: shadowClip / samples,
    highlightClip: highlightClip / samples,
    meanSaturation,
    warmCast,
    tintCast,
    neutralShare,
    hasNeutralReference: chosen !== null,
  };
}

/** Turns image statistics into a small, ranked set of one-tap suggestions. */
export function suggestFromStats(stats: ImageStats, max = 4): EnhanceSuggestion[] {
  const limit = Math.max(0, Math.floor(max));
  if (limit === 0) return [];

  const targeted: EnhanceSuggestion[] = [];
  const adjust = (
    id: string,
    label: string,
    detail: string,
    score: number,
    changes: Partial<AdjustmentParams>,
  ): void => {
    targeted.push({
      id,
      label,
      detail,
      score,
      apply: { type: "adjust", changes },
    });
  };

  if (stats.meanLuma < 0.36) {
    const ev = roundTo(clamp((0.47 - stats.meanLuma) * 1.2, 0.15, 0.65), 0.05);
    adjust(
      "exposure",
      `Brighten +${ev.toFixed(2)} EV`,
      "The photo is underexposed overall",
      0.55 + clamp((0.36 - stats.meanLuma) / 0.36, 0, 0.35),
      { exposure: ev },
    );
  } else if (stats.meanLuma > 0.68) {
    const ev = roundTo(clamp((0.54 - stats.meanLuma), -0.55, -0.15), 0.05);
    adjust(
      "exposure",
      `Darken ${ev.toFixed(2)} EV`,
      "The scene is brighter than average",
      0.5 + clamp((stats.meanLuma - 0.68) / 0.3, 0, 0.35),
      { exposure: ev },
    );
  }

  if (stats.highlightClip > 0.012) {
    const delta = -roundTo(clamp(stats.highlightClip * 6, 0.2, 0.55), 0.05);
    adjust(
      "highlights",
      `Recover highlights ${delta.toFixed(2)}`,
      "Bright areas are close to clipping",
      0.55 + clamp(stats.highlightClip * 5, 0, 0.35),
      { highlights: delta },
    );
  }

  if (stats.shadowClip > 0.035 && stats.meanLuma > 0.2) {
    const delta = roundTo(clamp(stats.shadowClip * 3, 0.2, 0.5), 0.05);
    adjust(
      "shadows",
      `Lift shadows +${delta.toFixed(2)}`,
      "Dark areas may be losing detail",
      0.5 + clamp(stats.shadowClip * 2, 0, 0.35),
      { shadows: delta },
    );
  }

  if (
    stats.contrast < 0.42 &&
    stats.meanLuma > 0.18 &&
    stats.meanLuma < 0.82
  ) {
    const delta = roundTo(
      clamp((0.48 - stats.contrast) * 0.8, 0.1, 0.25),
      0.05,
    );
    adjust(
      "contrast",
      `Add contrast +${delta.toFixed(2)}`,
      "The tonal range looks a little flat",
      0.4 + clamp((0.42 - stats.contrast) * 1.5, 0, 0.3),
      { contrast: delta },
    );
  }

  if (
    stats.meanSaturation > 0.035 &&
    stats.meanSaturation < 0.27 &&
    stats.meanLuma > 0.1
  ) {
    const delta = roundTo(
      clamp((0.32 - stats.meanSaturation) * 1.3, 0.15, 0.4),
      0.05,
    );
    adjust(
      "vibrance",
      `Boost vibrance +${delta.toFixed(2)}`,
      "Colours are mostly muted",
      0.45 + clamp((0.27 - stats.meanSaturation) * 1.5, 0, 0.3),
      { vibrance: delta },
    );
  }

  if (stats.hasNeutralReference && Math.abs(stats.warmCast) > 0.085) {
    const delta = roundTo(clamp(-stats.warmCast * 1.6, -0.35, 0.35), 0.05);
    if (Math.abs(delta) >= 0.05) {
      const warming = delta > 0;
      adjust(
        "temperature",
        warming
          ? `Warm up +${delta.toFixed(2)}`
          : `Cool down ${delta.toFixed(2)}`,
        warming ? "Neutral tones read cool" : "Neutral tones read warm",
        0.5 + clamp((Math.abs(stats.warmCast) - 0.085) * 1.5, 0, 0.3),
        { temperature: delta },
      );
    }
  }

  if (stats.hasNeutralReference && Math.abs(stats.tintCast) > 0.045) {
    const delta = roundTo(clamp(stats.tintCast * 3.2, -0.3, 0.3), 0.05);
    if (Math.abs(delta) >= 0.05) {
      const magenta = delta > 0;
      adjust(
        "tint",
        `Shift tint ${delta > 0 ? "+" : ""}${delta.toFixed(2)}`,
        magenta
          ? "Neutral tones lean green — add magenta"
          : "Neutral tones lean magenta — add green",
        0.4 + clamp((Math.abs(stats.tintCast) - 0.045) * 2, 0, 0.25),
        { tint: delta },
      );
    }
  }

  targeted.sort((a, b) => b.score - a.score);

  const results: EnhanceSuggestion[] = [];
  const tuned = tunedEnhanceSuggestion(stats);
  if (tuned) results.push(tuned);
  for (const suggestion of targeted) {
    if (results.length >= limit) break;
    results.push(suggestion);
  }
  return results.slice(0, limit);
}

function tunedEnhanceSuggestion(stats: ImageStats): EnhanceSuggestion | null {
  const shadowNeed = clamp((stats.shadowClip - 0.02) * 4, 0, 0.6);
  const highlightNeed = clamp((stats.highlightClip - 0.01) * 7, 0, 0.55);
  const hasColour = stats.meanSaturation > 0.04;
  const vibranceNeed = hasColour
    ? clamp((0.34 - stats.meanSaturation) * 1.5, 0, 0.45)
    : 0;

  if (shadowNeed < 0.12 && highlightNeed < 0.1 && vibranceNeed < 0.1) {
    return null;
  }

  const urgency = Math.max(
    shadowNeed / 0.6,
    highlightNeed / 0.55,
    vibranceNeed / 0.45,
  );
  const strength = round(clamp(0.5 + 0.25 * urgency, 0.5, 0.75), 2);
  return {
    id: "enhance",
    label: `Smart enhance ${Math.round(strength * 100)}%`,
    detail: "Tuned to this photo's shadows, highlights and colour",
    score: 0.5 + 0.45 * urgency,
    apply: {
      type: "enhance",
      params: {
        strength,
        shadows: round(Math.max(0.12, shadowNeed), 2),
        highlights: round(-Math.max(0.1, highlightNeed), 2),
        vibrance: round(Math.max(0.08, vibranceNeed), 2),
      },
    },
  };
}

/** Convenience entry point for a canvas snapshot; returns [] for empty input. */
export function suggestEnhancements(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  max = 4,
): EnhanceSuggestion[] {
  const stats = analyzePixels(pixels, width, height);
  return stats ? suggestFromStats(stats, max) : [];
}
