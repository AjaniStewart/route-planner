import type { ElevationStats } from '../analysis/elevation';
import type { InterruptionStats, RoutePoi } from '../analysis/interruptions';
import type { RouteEdge } from '../services/valhalla';
import {
  computeSurfaceBreakdown,
  countCrossingEvents,
  roadFraction,
  SURFACE_LABELS,
} from '../analysis/surface';
import { formatDistance, formatDuration, formatElevation, type UnitSystem } from '../units';

export interface StatsPanelProps {
  totalM: number;
  elevation: ElevationStats;
  interruptions: InterruptionStats;
  waterPois: RoutePoi[];
  edges: RouteEdge[];
  units: UnitSystem;
  pending: boolean;
  poisAvailable: boolean;
}

export function StatsPanel({
  totalM,
  elevation,
  interruptions,
  waterPois,
  edges,
  units,
  pending,
  poisAvailable,
}: StatsPanelProps) {
  const surfaces = computeSurfaceBreakdown(edges);
  const onRoad = roadFraction(edges);
  // Both terms must be counts of crossing *events* for this subtraction to mean
  // anything — hence countCrossingEvents rather than a raw edge tally.
  const totalCrossings = countCrossingEvents(edges);
  const unsignalized = Math.max(0, totalCrossings - interruptions.crossings.length);
  const water = waterPois.filter((p) => p.kind === 'drinking_water');

  return (
    <section className="panel">
      <div className="stat-grid">
        <Stat label="Distance" value={formatDistance(totalM, units)} />
        <Stat label="Climb" value={formatElevation(elevation.gainM, units)} />
        <Stat label="Descent" value={formatElevation(elevation.lossM, units)} />
        <Stat
          label="Stop lights"
          value={pending ? '…' : poisAvailable ? String(interruptions.crossings.length) : '—'}
          hint={
            pending
              ? 'checking'
              : !poisAvailable
                ? 'signal data unavailable'
                : interruptions.crossings.length > 0
                  ? `~${formatDuration(interruptions.expectedWaitS)} stopped`
                  : 'no signals on route'
          }
        />
      </div>

      {/* Without signal data, road crossings cannot be split into signalized and
          unsignalized — so the wording drops that claim rather than guessing. */}
      {!poisAvailable && totalCrossings > 0 && (
        <p className="note">
          <strong>{totalCrossings}</strong> road crossing
          {totalCrossings === 1 ? '' : 's'} on this route. Signal data is unavailable, so
          the wait time is unknown.
        </p>
      )}

      {poisAvailable && (interruptions.crossings.length > 0 || unsignalized > 0) && (
        <p className="note">
          {interruptions.crossings.length > 0 && (
            <>
              <strong>{interruptions.crossings.length}</strong> signalized crossing
              {interruptions.crossings.length === 1 ? '' : 's'}, costing roughly{' '}
              <strong>{formatDuration(interruptions.expectedWaitS)}</strong> of standing
              still.{' '}
            </>
          )}
          {unsignalized > 0 && (
            <>
              Another <strong>{unsignalized}</strong> unsignalized crossing
              {unsignalized === 1 ? '' : 's'} to watch for.
            </>
          )}
        </p>
      )}

      {surfaces.length > 0 && (
        <div className="block">
          <h3>Surface</h3>
          <div className="surface-bar" role="img" aria-label="Surface composition">
            {surfaces.map((s) => (
              <div
                key={s.class}
                className={`surface-seg surface-${s.class}`}
                style={{ width: `${s.fraction * 100}%` }}
                title={`${SURFACE_LABELS[s.class]} — ${Math.round(s.fraction * 100)}%`}
              />
            ))}
          </div>
          <ul className="legend">
            {surfaces.map((s) => (
              <li key={s.class}>
                <span className={`swatch surface-${s.class}`} />
                {SURFACE_LABELS[s.class]} {Math.round(s.fraction * 100)}%
              </li>
            ))}
          </ul>
          {edges.length > 0 && (
            <p className="muted small">
              {Math.round(onRoad * 100)}% of this route is on roads rather than
              footways or paths.
            </p>
          )}
        </div>
      )}

      {water.length > 0 && (
        <div className="block">
          <h3>Water on route</h3>
          <ul className="poi-list">
            {water.slice(0, 6).map((poi) => (
              <li key={poi.id}>
                <span className="swatch water" />
                {poi.name ?? 'Drinking water'} at {formatDistance(poi.distanceAlongM, units)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}
