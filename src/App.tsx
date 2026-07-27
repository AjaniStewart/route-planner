import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { MapView } from './map/MapView';
import { Toolbar } from './ui/Toolbar';
import { StatsPanel } from './ui/StatsPanel';
import { SplitsTable } from './ui/SplitsTable';
import { ElevationChart } from './ui/ElevationChart';
import { SavedRoutes } from './ui/SavedRoutes';
import { LocationSearch } from './ui/LocationSearch';
import type { GeocodeResult } from './services/geocode';
import {
  initialRouteState,
  isRouteComplete,
  routeReducer,
} from './state/routeStore';
import { useRouteComputation } from './state/useRouteComputation';
import { pointAtDistance } from './services/geo';
import { downloadGpx } from './export/gpx';
import { buildCueSheet } from './export/cuesheet';
import { buildShareUrl, decodeRouteFromHash } from './export/shareUrl';
import {
  deleteRoute,
  listRoutes,
  saveRoute,
  type SavedRoute,
} from './storage/localRoutes';
import { formatDistance, parsePace, type UnitSystem } from './units';
import type { LatLng } from './services/polyline';

const UNITS_KEY = 'rp:units';
const DEFAULT_PACE = '8:30';

type Tab = 'overview' | 'splits' | 'cues';

export default function App() {
  const [state, dispatch] = useReducer(routeReducer, initialRouteState);
  const [units, setUnits] = useState<UnitSystem>(
    () => (localStorage.getItem(UNITS_KEY) as UnitSystem) ?? 'imperial',
  );
  const [goalPaceInput, setGoalPaceInput] = useState(DEFAULT_PACE);
  const [hoverDistanceM, setHoverDistanceM] = useState<number | null>(null);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>(() => listRoutes());
  const [tab, setTab] = useState<Tab>('overview');
  const [toast, setToast] = useState<string | null>(null);
  const [mapCenter, setMapCenter] = useState<LatLng | null>(null);
  const [flyTo, setFlyTo] = useState<{ lat: number; lon: number; nonce: number } | null>(
    null,
  );

  const derived = useRouteComputation(state, dispatch);
  const complete = isRouteComplete(state);

  useEffect(() => {
    localStorage.setItem(UNITS_KEY, units);
  }, [units]);

  // A shared link populates the route on first load; the client re-routes the
  // waypoints itself, so the link only had to carry those.
  useEffect(() => {
    const shared = decodeRouteFromHash(window.location.hash);
    if (shared) dispatch({ type: 'load', waypoints: shared });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Undo/redo shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
      event.preventDefault();
      dispatch({ type: event.shiftKey ? 'redo' : 'undo' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const paceSeconds = parsePace(goalPaceInput);
  const paceValid = paceSeconds !== null;
  const effectivePace = paceSeconds ?? parsePace(DEFAULT_PACE)!;

  const hoverPoint = useMemo<LatLng | null>(() => {
    if (hoverDistanceM === null || derived.shape.length < 2) return null;
    return pointAtDistance(derived.shape, derived.cumulative, hoverDistanceM);
  }, [hoverDistanceM, derived.shape, derived.cumulative]);

  const cues = useMemo(() => buildCueSheet(state.legs), [state.legs]);

  const handleMapClick = useCallback((point: LatLng) => {
    dispatch({ type: 'addWaypoint', point });
  }, []);

  const handleWaypointMove = useCallback((index: number, point: LatLng) => {
    dispatch({ type: 'moveWaypoint', index, point });
  }, []);

  const handleWaypointDelete = useCallback((index: number) => {
    dispatch({ type: 'deleteWaypoint', index });
  }, []);

  const handleLocationSelect = useCallback(
    (result: GeocodeResult) => {
      const hadRoute = state.waypoints.length > 0;
      dispatch({ type: 'setStart', point: { lat: result.lat, lon: result.lon } });
      setFlyTo({ lat: result.lat, lon: result.lon, nonce: Date.now() });
      setToast(
        hadRoute ? `Start moved to ${result.label}` : `Starting at ${result.label}`,
      );
    },
    [state.waypoints.length],
  );

  const handleSave = (name: string) => {
    if (state.waypoints.length < 2) return;
    saveRoute(name, state.waypoints, derived.totalM, derived.elevation.gainM);
    setSavedRoutes(listRoutes());
    setToast('Route saved to this browser');
  };

  const handleShare = async () => {
    const url = buildShareUrl(state.waypoints);
    window.history.replaceState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      setToast('Share link copied');
    } catch {
      setToast('Share link is now in the address bar');
    }
  };

  const legErrors = Object.values(state.legErrors);

  return (
    <div className="app">
      <header className="header">
        <div className="header-text">
          <h1>
            Route Planner<span className="dot" />
          </h1>
          <p className="tagline">
            Search an address or click the map. The line follows sidewalks and paths.
          </p>
        </div>
        <LocationSearch
          near={mapCenter}
          onSelect={handleLocationSelect}
          hasRoute={state.waypoints.length > 0}
        />
      </header>

      {/* The data-* attributes expose routing progress to end-to-end checks:
          they make "did dragging this waypoint re-route exactly two legs?"
          observable from outside React without reaching into component state. */}
      <div
        className="map-wrap"
        data-waypoints={state.waypoints.length}
        data-legs={state.legs.length}
        data-routed={state.legs.filter((l) => l !== null).length}
      >
        <MapView
          waypoints={state.waypoints}
          shape={derived.shape}
          crossings={derived.interruptions.crossings}
          waterPois={derived.waterPois}
          hoverPoint={hoverPoint}
          flyTo={flyTo}
          onMapClick={handleMapClick}
          onWaypointMove={handleWaypointMove}
          onWaypointDelete={handleWaypointDelete}
          onCenterChange={setMapCenter}
        />

        {state.waypoints.length === 0 && (
          <div className="map-hint">
            <strong>Search an address, or click anywhere to start.</strong>
            <span>
              Each click adds a point. Drag to adjust, right-click to remove.
            </span>
          </div>
        )}

        {derived.routingLegs > 0 && <div className="map-status">Finding the route…</div>}
      </div>

      <aside className="sidebar">
        <Toolbar
          units={units}
          onUnitsChange={setUnits}
          canUndo={state.past.length > 0}
          canRedo={state.future.length > 0}
          onUndo={() => dispatch({ type: 'undo' })}
          onRedo={() => dispatch({ type: 'redo' })}
          onClear={() => dispatch({ type: 'clear' })}
          onCloseLoop={() => dispatch({ type: 'closeLoop' })}
          onOutAndBack={() => dispatch({ type: 'outAndBack' })}
          onTrimTo={(meters) => dispatch({ type: 'trimTo', meters })}
          onOutAndBackTo={(meters) => dispatch({ type: 'outAndBackTo', meters })}
          routeComplete={complete}
          waypointCount={state.waypoints.length}
          totalM={derived.totalM}
        />

        {legErrors.length > 0 && (
          <p className="banner error">
            {legErrors[0]} Try moving that point closer to a path.
          </p>
        )}
        {derived.analysisError && <p className="banner warn">{derived.analysisError}</p>}

        <nav className="tabs" role="tablist">
          {(['overview', 'splits', 'cues'] as Tab[]).map((id) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'active' : ''}
              onClick={() => setTab(id)}
            >
              {id === 'overview' ? 'Overview' : id === 'splits' ? 'Splits' : 'Directions'}
            </button>
          ))}
        </nav>

        {tab === 'overview' && (
          <StatsPanel
            totalM={derived.totalM}
            elevation={derived.elevation}
            interruptions={derived.interruptions}
            waterPois={derived.waterPois}
            edges={derived.edges}
            units={units}
            pending={derived.analysisPending}
            poisAvailable={derived.poisAvailable}
          />
        )}

        {tab === 'splits' && (
          <SplitsTable
            elevation={derived.elevation}
            units={units}
            goalPaceSec={effectivePace}
            goalPaceInput={goalPaceInput}
            onGoalPaceChange={setGoalPaceInput}
            paceValid={paceValid}
          />
        )}

        {tab === 'cues' && (
          <section className="panel">
            {cues.length === 0 ? (
              <p className="muted">Directions appear once the route is drawn.</p>
            ) : (
              <ol className="cues">
                {cues.map((cue, i) => (
                  <li key={i}>
                    <span className="cue-distance">
                      {formatDistance(cue.distanceM, units, 2)}
                    </span>
                    <span>{cue.instruction}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        <section className="panel actions">
          <button
            onClick={() =>
              downloadGpx('Route', derived.shape, derived.elevation.profile)
            }
            disabled={!complete}
            title="Download for a Garmin, Coros or Apple Watch"
          >
            Export GPX
          </button>
          <button onClick={handleShare} disabled={state.waypoints.length < 2}>
            Copy share link
          </button>
        </section>

        <SavedRoutes
          routes={savedRoutes}
          units={units}
          canSave={state.waypoints.length >= 2}
          onSave={handleSave}
          onLoad={(route) => {
            dispatch({ type: 'load', waypoints: route.waypoints });
            setToast(`Loaded “${route.name}”`);
          }}
          onDelete={(id) => {
            deleteRoute(id);
            setSavedRoutes(listRoutes());
          }}
        />
      </aside>

      <footer className="chart-wrap">
        <ElevationChart
          elevation={derived.elevation}
          crossings={derived.interruptions.crossings}
          units={units}
          hoverDistanceM={hoverDistanceM}
          onHoverDistance={setHoverDistanceM}
        />
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
