import { useState } from 'react';
import { distanceLabel, fromDistance, toDistance, type UnitSystem } from '../units';

export interface ToolbarProps {
  units: UnitSystem;
  onUnitsChange: (units: UnitSystem) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onCloseLoop: () => void;
  onOutAndBack: () => void;
  onTrimTo: (meters: number) => void;
  onOutAndBackTo: (meters: number) => void;
  routeComplete: boolean;
  waypointCount: number;
  totalM: number;
}

export function Toolbar({
  units,
  onUnitsChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClear,
  onCloseLoop,
  onOutAndBack,
  onTrimTo,
  onOutAndBackTo,
  routeComplete,
  waypointCount,
  totalM,
}: ToolbarProps) {
  const [target, setTarget] = useState('5');
  const targetValue = Number(target);
  const targetM = Number.isFinite(targetValue) ? fromDistance(targetValue, units) : 0;

  const hasRoute = routeComplete && waypointCount >= 2;
  // Trimming can only remove distance; extending would require inventing
  // geometry the user never drew.
  const canTrim = hasRoute && targetM > 0 && targetM < totalM;
  // An out-and-back to the target trims to half, then mirrors.
  const canOutAndBackTo = hasRoute && targetM > 0 && targetM / 2 < totalM;

  return (
    <div className="toolbar">
      <div className="toolbar-group">
        <button onClick={onUndo} disabled={!canUndo} title="Undo (⌘Z)">
          Undo
        </button>
        <button onClick={onRedo} disabled={!canRedo} title="Redo (⇧⌘Z)">
          Redo
        </button>
        <button onClick={onClear} disabled={waypointCount === 0}>
          Clear
        </button>
      </div>

      <div className="toolbar-group">
        <button onClick={onCloseLoop} disabled={!hasRoute} title="Route back to the start">
          Close loop
        </button>
        <button onClick={onOutAndBack} disabled={!hasRoute} title="Turn around and retrace">
          Out &amp; back
        </button>
      </div>

      <div className="toolbar-group target">
        <label htmlFor="target-distance">Make it</label>
        <input
          id="target-distance"
          type="number"
          min="0.1"
          step="0.1"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
        <span className="muted">{distanceLabel(units)}</span>
        <button
          onClick={() => onTrimTo(targetM)}
          disabled={!canTrim}
          title={
            canTrim
              ? `Trim to exactly ${target} ${distanceLabel(units)}`
              : `Draw past ${target} ${distanceLabel(units)} first — trimming only shortens`
          }
        >
          Trim
        </button>
        <button
          onClick={() => onOutAndBackTo(targetM)}
          disabled={!canOutAndBackTo}
          title={`Go out ${(toDistance(targetM, units) / 2).toFixed(2)} ${distanceLabel(units)} and turn around`}
        >
          Out &amp; back to
        </button>
      </div>

      <div className="toolbar-group units">
        <button
          className={units === 'imperial' ? 'active' : ''}
          onClick={() => onUnitsChange('imperial')}
        >
          mi
        </button>
        <button
          className={units === 'metric' ? 'active' : ''}
          onClick={() => onUnitsChange('metric')}
        >
          km
        </button>
      </div>
    </div>
  );
}
