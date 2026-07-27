import type { LatLng } from '../services/polyline';
import type { Maneuver, RoutedLeg } from '../services/valhalla';
import { pathLength } from '../services/geo';

/**
 * Route state and the reducer that mutates it.
 *
 * The route is an array of legs between consecutive waypoints, never a single
 * monolithic path. That shape is what makes editing cheap: dragging waypoint i
 * invalidates only legs i-1 and i, so a drag costs two routing requests
 * regardless of how long the run is. Storing one merged path would mean
 * re-routing the entire route on every edit — slow, and abusive toward a free
 * community server.
 *
 * `legs[i]` connects `waypoints[i]` to `waypoints[i+1]`, so there are always
 * exactly `waypoints.length - 1` leg slots. A `null` slot means "stale, needs
 * routing" and is what the computation hook watches.
 */

export interface Leg {
  shape: LatLng[];
  meters: number;
  maneuvers: Maneuver[];
}

export type LegSlot = Leg | null;

export interface RouteState {
  waypoints: LatLng[];
  legs: LegSlot[];
  /** Leg indices that failed to route, with the reason. */
  legErrors: Record<number, string>;
  past: Snapshot[];
  future: Snapshot[];
}

interface Snapshot {
  waypoints: LatLng[];
  legs: LegSlot[];
}

export const initialRouteState: RouteState = {
  waypoints: [],
  legs: [],
  legErrors: {},
  past: [],
  future: [],
};

/** Undo depth. Deep enough to recover from a bad edit, bounded so long
 * sessions don't accumulate unbounded geometry. */
const MAX_HISTORY = 50;

export type RouteAction =
  | { type: 'addWaypoint'; point: LatLng }
  | { type: 'setStart'; point: LatLng }
  | { type: 'moveWaypoint'; index: number; point: LatLng }
  | { type: 'deleteWaypoint'; index: number }
  // Async results carry the endpoints they were requested for so a reply that
  // arrives after the route moved underneath it can be discarded.
  | { type: 'legResolved'; index: number; from: LatLng; to: LatLng; leg: RoutedLeg }
  | { type: 'legFailed'; index: number; from: LatLng; to: LatLng; message: string }
  | { type: 'closeLoop' }
  | { type: 'outAndBack' }
  | { type: 'trimTo'; meters: number }
  | { type: 'outAndBackTo'; meters: number }
  | { type: 'clear' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'load'; waypoints: LatLng[] };

function snapshot(state: RouteState): Snapshot {
  return { waypoints: state.waypoints, legs: state.legs };
}

/**
 * Is leg `index` still the connection between `from` and `to`?
 *
 * Routing replies are asynchronous, and a user can drag or delete a waypoint
 * while one is in flight. Indices alone are not stable across a delete, so the
 * endpoints are re-checked before a reply is allowed to land — otherwise a slow
 * response could overwrite a leg the user has since moved elsewhere.
 */
function legMatches(state: RouteState, index: number, from: LatLng, to: LatLng): boolean {
  if (index < 0 || index >= state.legs.length) return false;
  const currentFrom = state.waypoints[index];
  const currentTo = state.waypoints[index + 1];
  return (
    !!currentFrom &&
    !!currentTo &&
    currentFrom.lat === from.lat &&
    currentFrom.lon === from.lon &&
    currentTo.lat === to.lat &&
    currentTo.lon === to.lon
  );
}

/** Record an undo point and drop the redo branch. */
function withHistory(state: RouteState, next: Partial<RouteState>): RouteState {
  return {
    ...state,
    ...next,
    past: [...state.past, snapshot(state)].slice(-MAX_HISTORY),
    future: [],
  };
}

function reverseLeg(leg: Leg): Leg {
  return {
    shape: [...leg.shape].reverse(),
    meters: leg.meters,
    // Turn-by-turn text does not survive reversal; the cue sheet re-derives what
    // it can and simply omits directions for mirrored legs.
    maneuvers: [],
  };
}

export function routeReducer(state: RouteState, action: RouteAction): RouteState {
  switch (action.type) {
    case 'addWaypoint': {
      const waypoints = [...state.waypoints, action.point];
      // Only the new trailing leg needs routing.
      const legs = waypoints.length > 1 ? [...state.legs, null] : [];
      return withHistory(state, { waypoints, legs, legErrors: {} });
    }

    case 'setStart': {
      // Searching an address on an empty map begins the route there; doing it
      // with a route already drawn relocates the start and re-routes only the
      // first leg. Never destructive — a single undo puts it back.
      if (state.waypoints.length === 0) {
        return withHistory(state, { waypoints: [action.point], legs: [], legErrors: {} });
      }
      return routeReducer(state, { type: 'moveWaypoint', index: 0, point: action.point });
    }

    case 'moveWaypoint': {
      const waypoints = [...state.waypoints];
      waypoints[action.index] = action.point;

      // Invalidate only the legs touching this waypoint.
      const legs = [...state.legs];
      if (action.index - 1 >= 0) legs[action.index - 1] = null;
      if (action.index < legs.length) legs[action.index] = null;

      return withHistory(state, { waypoints, legs, legErrors: {} });
    }

    case 'deleteWaypoint': {
      if (state.waypoints.length === 0) return state;
      const waypoints = state.waypoints.filter((_, i) => i !== action.index);

      let legs: LegSlot[];
      if (waypoints.length < 2) {
        legs = [];
      } else if (action.index === 0) {
        legs = state.legs.slice(1);
      } else if (action.index === state.waypoints.length - 1) {
        legs = state.legs.slice(0, -1);
      } else {
        // Removing an interior waypoint fuses its two legs into one new leg.
        legs = [
          ...state.legs.slice(0, action.index - 1),
          null,
          ...state.legs.slice(action.index + 1),
        ];
      }

      return withHistory(state, { waypoints, legs, legErrors: {} });
    }

    case 'legResolved': {
      // Async result: not a user edit, so it must not create an undo entry.
      if (!legMatches(state, action.index, action.from, action.to)) return state;
      const legs = [...state.legs];
      legs[action.index] = {
        shape: action.leg.shape,
        meters: action.leg.meters,
        maneuvers: action.leg.maneuvers,
      };
      const legErrors = { ...state.legErrors };
      delete legErrors[action.index];
      return { ...state, legs, legErrors };
    }

    case 'legFailed': {
      if (!legMatches(state, action.index, action.from, action.to)) return state;
      return {
        ...state,
        legErrors: { ...state.legErrors, [action.index]: action.message },
      };
    }

    case 'closeLoop': {
      if (state.waypoints.length < 2) return state;
      const waypoints = [...state.waypoints, state.waypoints[0]];
      return withHistory(state, { waypoints, legs: [...state.legs, null], legErrors: {} });
    }

    case 'outAndBack': {
      if (state.waypoints.length < 2) return state;
      if (state.legs.some((l) => l === null)) return state;

      // Walking the drawn route in reverse needs no new routing: for pedestrian
      // travel the return path is the same geometry, so mirror it directly and
      // spare the server every leg.
      const legs = state.legs as Leg[];
      const mirroredWaypoints = [...state.waypoints].slice(0, -1).reverse();
      const mirroredLegs = [...legs].reverse().map(reverseLeg);

      return withHistory(state, {
        waypoints: [...state.waypoints, ...mirroredWaypoints],
        legs: [...state.legs, ...mirroredLegs],
        legErrors: {},
      });
    }

    case 'trimTo': {
      if (state.legs.some((l) => l === null)) return state;
      const legs = state.legs as Leg[];

      let remaining = action.meters;
      const keptLegs: Leg[] = [];
      const keptWaypoints: LatLng[] = [state.waypoints[0]];

      for (let i = 0; i < legs.length; i++) {
        const leg = legs[i];
        if (remaining >= leg.meters) {
          keptLegs.push(leg);
          keptWaypoints.push(state.waypoints[i + 1]);
          remaining -= leg.meters;
          continue;
        }

        // Target falls inside this leg: cut it at the exact distance and stop.
        if (remaining > 0) {
          const cut = truncateShape(leg.shape, remaining);
          if (cut.length >= 2) {
            keptLegs.push({
              shape: cut,
              meters: pathLength(cut),
              maneuvers: [],
            });
            keptWaypoints.push(cut[cut.length - 1]);
          }
        }
        break;
      }

      if (keptWaypoints.length < 2) return state;
      return withHistory(state, {
        waypoints: keptWaypoints,
        legs: keptLegs,
        legErrors: {},
      });
    }

    case 'outAndBackTo': {
      // Go out half the target and turn around. Composed from the two primitives,
      // then collapsed to a single history entry so one undo reverses the whole
      // gesture rather than leaving the user mid-way through it.
      const trimmed = routeReducer(state, { type: 'trimTo', meters: action.meters / 2 });
      if (trimmed === state) return state;
      const mirrored = routeReducer(trimmed, { type: 'outAndBack' });
      if (mirrored === trimmed) return state;
      return { ...mirrored, past: [...state.past, snapshot(state)].slice(-MAX_HISTORY) };
    }

    case 'clear':
      return withHistory(state, { waypoints: [], legs: [], legErrors: {} });

    case 'load':
      return withHistory(state, {
        waypoints: action.waypoints,
        legs: action.waypoints.length > 1
          ? new Array(action.waypoints.length - 1).fill(null)
          : [],
        legErrors: {},
      });

    case 'undo': {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return {
        ...state,
        waypoints: previous.waypoints,
        legs: previous.legs,
        legErrors: {},
        past: state.past.slice(0, -1),
        future: [snapshot(state), ...state.future].slice(0, MAX_HISTORY),
      };
    }

    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return {
        ...state,
        waypoints: next.waypoints,
        legs: next.legs,
        legErrors: {},
        past: [...state.past, snapshot(state)].slice(-MAX_HISTORY),
        future: state.future.slice(1),
      };
    }

    default:
      return state;
  }
}

/** Cut a shape at an exact distance, interpolating the final point. */
function truncateShape(shape: LatLng[], targetM: number): LatLng[] {
  if (shape.length < 2) return shape;
  const out: LatLng[] = [shape[0]];
  let travelled = 0;

  for (let i = 1; i < shape.length; i++) {
    const segment = pathLength([shape[i - 1], shape[i]]);
    if (travelled + segment >= targetM) {
      const t = segment === 0 ? 0 : (targetM - travelled) / segment;
      out.push({
        lat: shape[i - 1].lat + t * (shape[i].lat - shape[i - 1].lat),
        lon: shape[i - 1].lon + t * (shape[i].lon - shape[i - 1].lon),
      });
      return out;
    }
    out.push(shape[i]);
    travelled += segment;
  }

  return out;
}

/** Concatenated route geometry, de-duplicating the shared point between legs. */
export function mergedShape(legs: LegSlot[]): LatLng[] {
  const out: LatLng[] = [];
  for (const leg of legs) {
    if (!leg) continue;
    for (let i = 0; i < leg.shape.length; i++) {
      if (out.length > 0 && i === 0) continue;
      out.push(leg.shape[i]);
    }
  }
  return out;
}

export function totalMeters(legs: LegSlot[]): number {
  return legs.reduce((sum, leg) => sum + (leg?.meters ?? 0), 0);
}

export function isRouteComplete(state: RouteState): boolean {
  return state.legs.length > 0 && state.legs.every((l) => l !== null);
}
