import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import {
  fetchElevation,
  fetchRouteAttributes,
  routeLeg,
  type ElevationSample,
  type RouteEdge,
} from '../services/valhalla';
import { fetchRoutePois, type Poi } from '../services/overpass';
import { cumulativeDistances } from '../services/geo';
import {
  isRouteComplete,
  mergedShape,
  totalMeters,
  type RouteAction,
  type RouteState,
} from './routeStore';
import {
  computeElevationStats,
  EMPTY_ELEVATION_STATS,
  type ElevationStats,
} from '../analysis/elevation';
import {
  computeInterruptions,
  placePois,
  EMPTY_INTERRUPTION_STATS,
  type InterruptionStats,
  type RoutePoi,
} from '../analysis/interruptions';

/**
 * Wait for the route to settle before spending a request on the expensive
 * endpoints. Dragging a waypoint fires many state updates; only the final
 * position deserves elevation, POI and surface lookups.
 */
const SETTLE_DELAY_MS = 400;

export interface DerivedRoute {
  shape: ReturnType<typeof mergedShape>;
  cumulative: number[];
  totalM: number;
  elevation: ElevationStats;
  interruptions: InterruptionStats;
  waterPois: RoutePoi[];
  edges: RouteEdge[];
  routingLegs: number;
  analysisPending: boolean;
  analysisError: string | null;
  /**
   * Whether the signal/amenity lookup actually succeeded. Without this, an
   * Overpass outage is indistinguishable from a route that genuinely has no
   * traffic lights — and reporting "0 stop lights" for unknown data is worse
   * than reporting nothing.
   */
  poisAvailable: boolean;
}

export function useRouteComputation(
  state: RouteState,
  dispatch: Dispatch<RouteAction>,
): DerivedRoute {
  const [elevationSamples, setElevationSamples] = useState<ElevationSample[]>([]);
  const [pois, setPois] = useState<Poi[]>([]);
  const [edges, setEdges] = useState<RouteEdge[]>([]);
  const [analysisPending, setAnalysisPending] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [poisAvailable, setPoisAvailable] = useState(false);
  const [routingLegs, setRoutingLegs] = useState(0);

  // Requests already in flight, keyed by endpoints rather than index: indices
  // shift when a waypoint is deleted, endpoints do not.
  const inFlight = useRef(new Set<string>());

  const shape = useMemo(() => mergedShape(state.legs), [state.legs]);
  const cumulative = useMemo(() => cumulativeDistances(shape), [shape]);
  const totalM = useMemo(() => totalMeters(state.legs), [state.legs]);
  const complete = isRouteComplete(state);

  // --- Leg routing -----------------------------------------------------------
  // Each null slot is fetched exactly once. No debounce here: a stale slot only
  // appears on a discrete edit (click, drop, delete), not continuously.
  useEffect(() => {
    const pending: Array<{ index: number; key: string }> = [];

    state.legs.forEach((leg, index) => {
      if (leg !== null) return;
      const from = state.waypoints[index];
      const to = state.waypoints[index + 1];
      if (!from || !to) return;

      const key = `${from.lat},${from.lon}->${to.lat},${to.lon}`;
      if (inFlight.current.has(key)) return;
      pending.push({ index, key });
    });

    if (pending.length === 0) return;

    // Deliberately no cancellation flag here.
    //
    // This effect re-runs whenever `state.legs` changes — including when one of
    // its own requests resolves. A cleanup that cancelled pending dispatches
    // would therefore kill the sibling request fired in the same pass: dragging
    // a waypoint starts two legs, the first to return invalidates the second,
    // and because `inFlight` still holds the second key it is never retried. The
    // leg stays unrouted forever.
    //
    // Stale replies are already handled correctly at the reducer, which checks
    // that a leg's endpoints still match before applying the result. That guard
    // is precise where a cancellation flag is merely blunt.
    for (const { index, key } of pending) {
      const from = state.waypoints[index];
      const to = state.waypoints[index + 1];
      inFlight.current.add(key);
      setRoutingLegs((n) => n + 1);

      routeLeg(from, to)
        .then((leg) => {
          dispatch({ type: 'legResolved', index, from, to, leg });
        })
        .catch((err: Error) => {
          if (err.name === 'AbortError') return;
          dispatch({ type: 'legFailed', index, from, to, message: err.message });
        })
        .finally(() => {
          inFlight.current.delete(key);
          setRoutingLegs((n) => Math.max(0, n - 1));
        });
    }
  }, [state.legs, state.waypoints, dispatch]);

  // --- Elevation, POIs and surface ------------------------------------------
  // Deferred until the route is whole and has stopped changing.
  useEffect(() => {
    if (!complete || shape.length < 2) {
      setElevationSamples([]);
      setPois([]);
      setEdges([]);
      setAnalysisError(null);
      setAnalysisPending(false);
      setPoisAvailable(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setAnalysisPending(true);
      setAnalysisError(null);

      // Elevation and surface come from Valhalla, POIs from Overpass. They are
      // settled independently so a flaky Overpass cannot blank the elevation
      // chart, which is the more important of the two.
      const elevation = fetchElevation(shape, controller.signal)
        .then(setElevationSamples)
        .catch((err: Error) => {
          if (err.name !== 'AbortError') setElevationSamples([]);
          throw err;
        });

      const attributes = fetchRouteAttributes(shape, controller.signal)
        .then(setEdges)
        .catch((err: Error) => {
          if (err.name !== 'AbortError') setEdges([]);
          throw err;
        });

      const poiLookup = fetchRoutePois(shape, controller.signal)
        .then((found) => {
          setPois(found);
          setPoisAvailable(true);
        })
        .catch((err: Error) => {
          if (err.name !== 'AbortError') {
            setPois([]);
            setPoisAvailable(false);
          }
          throw err;
        });

      Promise.allSettled([elevation, attributes, poiLookup]).then((results) => {
        if (controller.signal.aborted) return;
        setAnalysisPending(false);

        const failures = results.filter((r) => r.status === 'rejected');
        if (failures.length === results.length) {
          setAnalysisError('Could not load route details. Check your connection.');
        } else if (failures.length > 0) {
          const reason = (failures[0] as PromiseRejectedResult).reason as Error;
          setAnalysisError(reason?.message ?? 'Some route details are unavailable.');
        } else {
          setAnalysisError(null);
        }
      });
    }, SETTLE_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [complete, shape]);

  const elevation = useMemo(
    () =>
      elevationSamples.length >= 2
        ? computeElevationStats(elevationSamples)
        : EMPTY_ELEVATION_STATS,
    [elevationSamples],
  );

  const interruptions = useMemo(
    () =>
      pois.length > 0 && shape.length >= 2
        ? computeInterruptions(pois, shape, cumulative)
        : EMPTY_INTERRUPTION_STATS,
    [pois, shape, cumulative],
  );

  const waterPois = useMemo(
    () =>
      pois.length > 0 && shape.length >= 2
        ? placePois(pois, shape, cumulative, ['drinking_water', 'toilets'])
        : [],
    [pois, shape, cumulative],
  );

  return {
    shape,
    cumulative,
    totalM,
    elevation,
    interruptions,
    waterPois,
    edges,
    routingLegs,
    analysisPending,
    analysisError,
    poisAvailable,
  };
}
