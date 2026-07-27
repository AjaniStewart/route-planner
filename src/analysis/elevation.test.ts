import { describe, it, expect } from 'vitest';
import { computeElevationStats } from './elevation';
import { gapFactor, computeSplits } from './pace';
import type { ElevationSample } from '../services/valhalla';

/** Build a profile sampled every 50 m, matching what Valhalla's /height returns. */
function profile(elevations: number[], spacingM = 50): ElevationSample[] {
  return elevations.map((elevationM, i) => ({ distanceM: i * spacingM, elevationM }));
}

describe('elevation gain', () => {
  it('reports near-zero gain on a flat route with DEM noise', () => {
    // A genuinely flat riverside path. The terrain model jitters by a metre or
    // so per sample; summing raw positive deltas would rectify that noise into
    // hundreds of feet of phantom climbing.
    const noisy = [10, 11.2, 9.6, 10.8, 9.4, 10.5, 10.1, 9.7, 11, 10.2, 9.8, 10.6];
    const stats = computeElevationStats(profile(noisy));

    // Raw summation of this series would exceed 6 m; smoothing must kill it.
    const rawGain = noisy.reduce(
      (sum, e, i) => (i > 0 && e > noisy[i - 1] ? sum + (e - noisy[i - 1]) : sum),
      0,
    );
    expect(rawGain).toBeGreaterThan(5);
    expect(stats.gainM).toBeLessThan(1);
  });

  it('measures a real climb accurately', () => {
    // A steady 50 m ascent over 1 km, then back down.
    const up = Array.from({ length: 21 }, (_, i) => 100 + i * 2.5);
    const down = Array.from({ length: 20 }, (_, i) => 150 - (i + 1) * 2.5);
    const stats = computeElevationStats(profile([...up, ...down]));

    // The 120 m smoothing window rounds the summit, so a single sharp peak reads
    // a few metres low — the deliberate trade for not inventing gain out of DEM
    // noise. Within ~12% of the true 50 m is the accuracy this buys.
    expect(stats.gainM).toBeGreaterThan(44);
    expect(stats.gainM).toBeLessThan(52);
    expect(stats.lossM).toBeGreaterThan(44);
    expect(stats.lossM).toBeLessThan(52);
  });

  it('reports gain and loss separately on a rolling route', () => {
    const rolling = [0, 20, 5, 25, 10, 30];
    const stats = computeElevationStats(profile(rolling, 200));
    expect(stats.gainM).toBeGreaterThan(stats.lossM);
    expect(stats.lossM).toBeGreaterThan(10);
  });

  it('handles degenerate input without throwing', () => {
    expect(computeElevationStats([]).gainM).toBe(0);
    expect(computeElevationStats(profile([5])).gainM).toBe(0);
    expect(computeElevationStats(profile([5, 5, 5, 5])).gainM).toBe(0);
  });
});

describe('grade-adjusted pace', () => {
  it('is neutral on flat ground', () => {
    expect(gapFactor(0)).toBeCloseTo(1, 6);
  });

  it('costs more uphill and less downhill', () => {
    expect(gapFactor(0.06)).toBeGreaterThan(1.3);
    // A gentle descent is genuinely cheaper than the flat.
    expect(gapFactor(-0.05)).toBeLessThan(1);
  });

  it('turns steep descents costly again', () => {
    // Braking on a very steep downhill costs more than a gentle one — the
    // reason a simple linear adjustment is not good enough.
    expect(gapFactor(-0.3)).toBeGreaterThan(gapFactor(-0.1));
  });

  it('clamps beyond the range the model was fitted over', () => {
    // Outside +/-45% the quintic diverges; clamping must keep it finite.
    expect(gapFactor(5)).toBe(gapFactor(0.45));
    expect(gapFactor(-5)).toBe(gapFactor(-0.45));
    expect(Number.isFinite(gapFactor(100))).toBe(true);
  });

  it('predicts a slower split for the hilly mile', () => {
    const mile = 1609.344;
    const flat = computeSplits(profile([0, 0, 0, 0], mile / 3), mile, 480);
    const hilly = computeSplits(profile([0, 30, 60, 90], mile / 3), mile, 480);

    expect(flat[0].secondsPredicted).toBeCloseTo(480, 0);
    expect(hilly[0].secondsPredicted).toBeGreaterThan(flat[0].secondsPredicted);
  });
});
