import { useState } from 'react';
import type { SavedRoute } from '../storage/localRoutes';
import { formatDistance, formatElevation, type UnitSystem } from '../units';

export interface SavedRoutesProps {
  routes: SavedRoute[];
  units: UnitSystem;
  canSave: boolean;
  onSave: (name: string) => void;
  onLoad: (route: SavedRoute) => void;
  onDelete: (id: string) => void;
}

export function SavedRoutes({
  routes,
  units,
  canSave,
  onSave,
  onLoad,
  onDelete,
}: SavedRoutesProps) {
  const [name, setName] = useState('');

  const save = () => {
    onSave(name);
    setName('');
  };

  return (
    <section className="panel">
      <h3>Saved routes</h3>

      <div className="save-row">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSave) save();
          }}
          placeholder="Name this route"
          aria-label="Route name"
        />
        <button onClick={save} disabled={!canSave}>
          Save
        </button>
      </div>

      {routes.length === 0 ? (
        <p className="muted small">
          Saved routes live in this browser. Use the share link to move one elsewhere.
        </p>
      ) : (
        <ul className="route-list">
          {routes.map((route) => (
            <li key={route.id}>
              <button className="route-open" onClick={() => onLoad(route)}>
                <span className="route-name">{route.name}</span>
                <span className="muted small">
                  {formatDistance(route.distanceM, units)} ·{' '}
                  {formatElevation(route.gainM, units)} climb
                </span>
              </button>
              <button
                className="route-delete"
                onClick={() => onDelete(route.id)}
                aria-label={`Delete ${route.name}`}
                title="Delete"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
