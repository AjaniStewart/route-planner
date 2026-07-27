import type { ElevationSample } from '../services/valhalla';

/**
 * Elevation gain from a sampled terrain profile.
 *
 * Naively summing every positive delta between DEM samples overstates gain by
 * 2-3x: the elevation model carries noise of a meter or two per sample, and that
 * noise is rectified into fake climbing. A route that reads 800 ft against
 * Strava's 400 ft is the fastest way for a planner like this to lose trust, so
 * the raw profile is smoothed and then accumulated with hysteresis.
 *
 * Pipeline: resample onto a uniform grid -> moving-average smooth -> accumulate
 * only excursions that exceed a threshold.
 *
 * These constants are the tuning surface for "does the gain look right"; they
 * live together here on purpose.
 */
const RESAMPLE_INTERVAL_M = 10;
/** Half-width of the smoothing window. */
const SMOOTH_HALF_WINDOW_M = 60;
/** An excursion must exceed this to count as real climbing. */
const HYSTERESIS_M = 2;

export interface ElevationStats {
  gainM: number;
  lossM: number;
  minM: number;
  maxM: number;
  /** Uniformly spaced, smoothed profile — also what the chart draws. */
  profile: ElevationSample[];
}

export const EMPTY_ELEVATION_STATS: ElevationStats = {
  gainM: 0,
  lossM: 0,
  minM: 0,
  maxM: 0,
  profile: [],
};

/** Linear resample onto a uniform distance grid. */
function resample(samples: ElevationSample[], intervalM: number): ElevationSample[] {
  const total = samples[samples.length - 1].distanceM;
  if (total <= 0) return [...samples];

  const out: ElevationSample[] = [];
  let cursor = 0;

  for (let d = 0; d <= total; d += intervalM) {
    while (cursor < samples.length - 2 && samples[cursor + 1].distanceM < d) cursor++;
    const a = samples[cursor];
    const b = samples[cursor + 1] ?? a;
    const span = b.distanceM - a.distanceM;
    const t = span <= 0 ? 0 : (d - a.distanceM) / span;
    out.push({
      distanceM: d,
      elevationM: a.elevationM + t * (b.elevationM - a.elevationM),
    });
  }

  return out;
}

/** Centered moving average over a fixed distance window. */
function smooth(samples: ElevationSample[], halfWindowM: number): ElevationSample[] {
  const halfWidth = Math.max(1, Math.round(halfWindowM / RESAMPLE_INTERVAL_M));

  return samples.map((s, i) => {
    const start = Math.max(0, i - halfWidth);
    const end = Math.min(samples.length - 1, i + halfWidth);
    let sum = 0;
    for (let j = start; j <= end; j++) sum += samples[j].elevationM;
    return { distanceM: s.distanceM, elevationM: sum / (end - start + 1) };
  });
}

/**
 * Accumulate gain and loss, ignoring excursions smaller than the threshold.
 *
 * Tracks a reference elevation and only commits a change once the profile has
 * moved decisively away from it, so sensor jitter around a flat stretch
 * contributes nothing.
 */
function accumulate(samples: ElevationSample[]): { gainM: number; lossM: number } {
  if (samples.length < 2) return { gainM: 0, lossM: 0 };

  let gainM = 0;
  let lossM = 0;
  let reference = samples[0].elevationM;
  let direction: 0 | 1 | -1 = 0;

  for (let i = 1; i < samples.length; i++) {
    const current = samples[i].elevationM;
    const delta = current - reference;

    if (direction === 1) {
      // Climbing: extend the climb, or bank it once we turn back down.
      if (delta > 0) {
        gainM += delta;
        reference = current;
      } else if (-delta > HYSTERESIS_M) {
        direction = -1;
        reference = current;
      }
    } else if (direction === -1) {
      if (delta < 0) {
        lossM += -delta;
        reference = current;
      } else if (delta > HYSTERESIS_M) {
        direction = 1;
        reference = current;
      }
    } else if (delta > HYSTERESIS_M) {
      gainM += delta;
      reference = current;
      direction = 1;
    } else if (-delta > HYSTERESIS_M) {
      lossM += -delta;
      reference = current;
      direction = -1;
    }
  }

  return { gainM, lossM };
}

export function computeElevationStats(samples: ElevationSample[]): ElevationStats {
  if (samples.length < 2) return EMPTY_ELEVATION_STATS;

  const profile = smooth(resample(samples, RESAMPLE_INTERVAL_M), SMOOTH_HALF_WINDOW_M);
  const { gainM, lossM } = accumulate(profile);

  let minM = Infinity;
  let maxM = -Infinity;
  for (const s of profile) {
    if (s.elevationM < minM) minM = s.elevationM;
    if (s.elevationM > maxM) maxM = s.elevationM;
  }

  return { gainM, lossM, minM, maxM, profile };
}

/** Elevation at a given distance, for chart/map hover linking. */
export function elevationAt(profile: ElevationSample[], distanceM: number): number | null {
  if (profile.length === 0) return null;
  const idx = Math.round(distanceM / RESAMPLE_INTERVAL_M);
  return profile[Math.max(0, Math.min(profile.length - 1, idx))].elevationM;
}
