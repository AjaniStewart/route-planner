import { useMemo } from 'react';
import type { ElevationStats } from '../analysis/elevation';
import { computeSplits, hardestSplits, totalPredictedSeconds } from '../analysis/pace';
import {
  distanceLabel,
  formatDuration,
  formatElevation,
  formatPace,
  splitLengthM,
  toDistance,
  type UnitSystem,
} from '../units';

export interface SplitsTableProps {
  elevation: ElevationStats;
  units: UnitSystem;
  goalPaceSec: number;
  onGoalPaceChange: (input: string) => void;
  goalPaceInput: string;
  paceValid: boolean;
}

export function SplitsTable({
  elevation,
  units,
  goalPaceSec,
  onGoalPaceChange,
  goalPaceInput,
  paceValid,
}: SplitsTableProps) {
  const unit = splitLengthM(units);

  const splits = useMemo(
    () => computeSplits(elevation.profile, unit, goalPaceSec),
    [elevation.profile, unit, goalPaceSec],
  );

  const hardest = useMemo(() => hardestSplits(splits, 2), [splits]);
  const hardestIndices = new Set(hardest.map((s) => s.index));
  const predicted = totalPredictedSeconds(splits);

  return (
    <section className="panel">
      <div className="pace-input">
        <label htmlFor="goal-pace">
          Goal pace <span className="muted">(flat, per {distanceLabel(units)})</span>
        </label>
        <input
          id="goal-pace"
          type="text"
          inputMode="numeric"
          value={goalPaceInput}
          onChange={(e) => onGoalPaceChange(e.target.value)}
          placeholder="8:30"
          aria-invalid={!paceValid}
          className={paceValid ? '' : 'invalid'}
        />
        {!paceValid && <span className="error-text">Use m:ss, like 8:30</span>}
      </div>

      {splits.length === 0 ? (
        <p className="muted">Splits appear once the route has elevation data.</p>
      ) : (
        <>
          <p className="predicted">
            Predicted finish <strong>{formatDuration(predicted)}</strong>
            <span className="muted">
              {' '}
              · {formatPace(predicted / toDistance(
                elevation.profile[elevation.profile.length - 1].distanceM,
                units,
              ))}{' '}
              /{distanceLabel(units)} average
            </span>
          </p>

          <table className="splits">
            <thead>
              <tr>
                <th scope="col">{units === 'imperial' ? 'Mile' : 'Km'}</th>
                <th scope="col">Climb</th>
                <th scope="col">Adj. pace</th>
                <th scope="col">Time</th>
              </tr>
            </thead>
            <tbody>
              {splits.map((split) => {
                const partial = split.distanceM < unit * 0.98;
                return (
                  <tr
                    key={split.index}
                    className={hardestIndices.has(split.index) ? 'hard' : ''}
                  >
                    <th scope="row">
                      {split.index}
                      {partial && (
                        <span className="muted small">
                          {' '}
                          ({toDistance(split.distanceM, units).toFixed(2)})
                        </span>
                      )}
                    </th>
                    <td className={split.gainM - split.lossM > 5 ? 'up' : ''}>
                      {split.gainM >= 1 ? `+${formatElevation(split.gainM, units)}` : '—'}
                    </td>
                    <td>{formatPace(split.secondsPerUnitActual)}</td>
                    <td>{formatDuration(split.secondsPredicted)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {hardest.length > 0 && hardest.some((s) => s.gainM > 5) && (
            <p className="note">
              Hardest going:{' '}
              <strong>
                {units === 'imperial' ? 'mile' : 'km'}
                {hardest.length > 1 ? 's' : ''} {hardest.map((s) => s.index).join(' and ')}
              </strong>
              . Pace by effort there, not by the watch.
            </p>
          )}

          <p className="muted small">
            Adjusted pace uses the Minetti model of running cost on a gradient: a climb
            is charged as the flat distance that would take the same effort.
          </p>
        </>
      )}
    </section>
  );
}
