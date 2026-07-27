import type { ElevationSample } from '../services/valhalla';

/**
 * Grade-adjusted pace, from the Minetti (2002) measurements of the metabolic
 * cost of running on a gradient.
 *
 * Cr(i) is the energy cost in J/kg/m at gradient i (rise/run). Dividing by the
 * level-ground cost gives a multiplier: a segment at 6% grade costs about 1.4x
 * what the same distance costs flat, so it is treated as 1.4x the distance when
 * predicting time.
 */
const MINETTI_FLAT_COST = 3.6;

/**
 * Minetti's polynomial was fitted over gradients of +/-45%. Outside that range
 * the quintic diverges wildly, so the input is clamped rather than extrapolated.
 */
const MAX_GRADIENT = 0.45;

export function gradeCost(gradient: number): number {
  const i = Math.max(-MAX_GRADIENT, Math.min(MAX_GRADIENT, gradient));
  return (
    155.4 * i ** 5 -
    30.4 * i ** 4 -
    43.3 * i ** 3 +
    46.3 * i ** 2 +
    19.5 * i +
    MINETTI_FLAT_COST
  );
}

/** Cost multiplier relative to flat ground. */
export function gapFactor(gradient: number): number {
  return gradeCost(gradient) / MINETTI_FLAT_COST;
}

export interface Split {
  /** 1-based split number. */
  index: number;
  /** Distance covered by this split — the last one is usually partial. */
  distanceM: number;
  gainM: number;
  lossM: number;
  /** Distance that would cost the same effort on flat ground. */
  equivalentFlatM: number;
  /** Predicted duration in seconds at the goal effort. */
  secondsPredicted: number;
  /** Effective pace once terrain is accounted for, seconds per split unit. */
  secondsPerUnitActual: number;
}

/**
 * Split a route into fixed-length pieces and predict each one's duration.
 *
 * `goalPaceSecPerUnit` is the pace the runner could hold on flat ground; hills
 * inflate the predicted time via the Minetti factor rather than by any fudge.
 */
export function computeSplits(
  profile: ElevationSample[],
  splitLengthM: number,
  goalPaceSecPerUnit: number,
): Split[] {
  if (profile.length < 2 || splitLengthM <= 0) return [];

  const total = profile[profile.length - 1].distanceM;
  const splitCount = Math.ceil(total / splitLengthM);
  const splits: Split[] = [];

  for (let s = 0; s < splitCount; s++) {
    const start = s * splitLengthM;
    const end = Math.min(total, start + splitLengthM);

    let gainM = 0;
    let lossM = 0;
    let equivalentFlatM = 0;

    for (let i = 1; i < profile.length; i++) {
      const segStart = profile[i - 1].distanceM;
      const segEnd = profile[i].distanceM;
      if (segEnd <= start || segStart >= end) continue;

      // Clip the segment to the split boundary so hills are attributed to the
      // split they actually fall in.
      const clippedStart = Math.max(segStart, start);
      const clippedEnd = Math.min(segEnd, end);
      const segLen = segEnd - segStart;
      if (segLen <= 0) continue;

      const fraction = (clippedEnd - clippedStart) / segLen;
      const rise = (profile[i].elevationM - profile[i - 1].elevationM) * fraction;
      const run = clippedEnd - clippedStart;
      if (run <= 0) continue;

      if (rise > 0) gainM += rise;
      else lossM += -rise;

      equivalentFlatM += run * gapFactor(rise / run);
    }

    const distanceM = end - start;
    const secondsPredicted = (equivalentFlatM / splitLengthM) * goalPaceSecPerUnit;

    splits.push({
      index: s + 1,
      distanceM,
      gainM,
      lossM,
      equivalentFlatM,
      secondsPredicted,
      secondsPerUnitActual:
        distanceM > 0 ? (secondsPredicted / distanceM) * splitLengthM : 0,
    });
  }

  return splits;
}

export function totalPredictedSeconds(splits: Split[]): number {
  return splits.reduce((sum, s) => sum + s.secondsPredicted, 0);
}

/**
 * The splits that will hurt most, by effort relative to their length.
 * Partial splits are excluded — a 0.2 mi tail is not a "hard mile".
 */
export function hardestSplits(splits: Split[], count = 2): Split[] {
  return [...splits]
    .filter((s) => s.distanceM > 0)
    .sort(
      (a, b) =>
        b.equivalentFlatM / b.distanceM - a.equivalentFlatM / a.distanceM,
    )
    .slice(0, count)
    .sort((a, b) => a.index - b.index);
}
