import { useMemo, useRef } from 'react';
import type { ElevationStats } from '../analysis/elevation';
import type { Crossing } from '../analysis/interruptions';
import type { UnitSystem } from '../units';
import { formatDistance, formatElevation, toDistance, toElevation } from '../units';

const WIDTH = 1000;
const HEIGHT = 200;
const PAD = { top: 14, right: 12, bottom: 26, left: 46 };

export interface ElevationChartProps {
  elevation: ElevationStats;
  crossings: Crossing[];
  units: UnitSystem;
  hoverDistanceM: number | null;
  onHoverDistance: (distanceM: number | null) => void;
}

export function ElevationChart({
  elevation,
  crossings,
  units,
  hoverDistanceM,
  onHoverDistance,
}: ElevationChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { profile, minM, maxM } = elevation;

  const geometry = useMemo(() => {
    if (profile.length < 2) return null;

    const totalM = profile[profile.length - 1].distanceM;
    // A dead-flat route would otherwise divide by zero; a 10 m floor also stops
    // 2 m of noise from being drawn as a mountain range.
    const range = Math.max(maxM - minM, 10);
    const plotW = WIDTH - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;

    const x = (d: number) => PAD.left + (d / totalM) * plotW;
    const y = (e: number) => PAD.top + plotH - ((e - minM) / range) * plotH;

    const line = profile.map((s) => `${x(s.distanceM)},${y(s.elevationM)}`).join(' ');
    const area = `${PAD.left},${PAD.top + plotH} ${line} ${PAD.left + plotW},${PAD.top + plotH}`;

    return { totalM, range, plotW, plotH, x, y, line, area };
  }, [profile, minM, maxM]);

  if (!geometry) {
    return (
      <div className="chart-empty">
        Elevation appears once the route is drawn.
      </div>
    );
  }

  const { totalM, plotH, x, y, line, area } = geometry;

  const distanceFromEvent = (clientX: number): number => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const relative = ((clientX - rect.left) / rect.width) * WIDTH;
    const fraction = (relative - PAD.left) / (WIDTH - PAD.left - PAD.right);
    return Math.max(0, Math.min(1, fraction)) * totalM;
  };

  // Round-number ticks along the x axis, spaced to keep labels readable.
  const totalDisplay = toDistance(totalM, units);
  const tickStep = totalDisplay > 12 ? 5 : totalDisplay > 5 ? 2 : 1;
  const ticks: number[] = [];
  for (let d = tickStep; d < totalDisplay; d += tickStep) ticks.push(d);

  const hoverSample =
    hoverDistanceM === null
      ? null
      : profile[
          Math.max(
            0,
            Math.min(
              profile.length - 1,
              Math.round((hoverDistanceM / totalM) * (profile.length - 1)),
            ),
          )
        ];

  return (
    <div className="chart">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="chart-svg"
        onMouseMove={(e) => onHoverDistance(distanceFromEvent(e.clientX))}
        onMouseLeave={() => onHoverDistance(null)}
        role="img"
        aria-label={`Elevation profile: ${formatElevation(elevation.gainM, units)} of climbing over ${formatDistance(totalM, units)}`}
      >
        <polyline points={area} className="chart-area" />
        <polyline points={line} className="chart-line" />

        <line
          x1={PAD.left}
          y1={PAD.top + plotH}
          x2={WIDTH - PAD.right}
          y2={PAD.top + plotH}
          className="chart-axis"
        />

        {[minM, (minM + maxM) / 2, maxM].map((value, i) => (
          <g key={i}>
            <line
              x1={PAD.left}
              y1={y(value)}
              x2={WIDTH - PAD.right}
              y2={y(value)}
              className="chart-grid"
            />
            <text x={PAD.left - 8} y={y(value) + 4} className="chart-label" textAnchor="end">
              {Math.round(toElevation(value, units))}
            </text>
          </g>
        ))}

        {ticks.map((tick) => {
          const meters = (tick / totalDisplay) * totalM;
          return (
            <text
              key={tick}
              x={x(meters)}
              y={HEIGHT - 8}
              className="chart-label"
              textAnchor="middle"
            >
              {tick}
            </text>
          );
        })}

        {/* Stop lights as ticks on the baseline: where the route gets interrupted. */}
        {crossings.map((crossing, i) => (
          <line
            key={i}
            x1={x(crossing.distanceAlongM)}
            y1={PAD.top + plotH}
            x2={x(crossing.distanceAlongM)}
            y2={PAD.top + plotH - 12}
            className="chart-crossing"
          >
            <title>Stop light at {formatDistance(crossing.distanceAlongM, units, 2)}</title>
          </line>
        ))}

        {hoverSample && (
          <g>
            <line
              x1={x(hoverSample.distanceM)}
              y1={PAD.top}
              x2={x(hoverSample.distanceM)}
              y2={PAD.top + plotH}
              className="chart-cursor"
            />
            <circle
              cx={x(hoverSample.distanceM)}
              cy={y(hoverSample.elevationM)}
              r={4}
              className="chart-cursor-dot"
            />
          </g>
        )}
      </svg>

      <div className="chart-footer">
        {hoverSample ? (
          <span>
            {formatDistance(hoverSample.distanceM, units)} ·{' '}
            {formatElevation(hoverSample.elevationM, units)}
          </span>
        ) : (
          <span className="muted">Hover the profile to trace it on the map</span>
        )}
      </div>
    </div>
  );
}
