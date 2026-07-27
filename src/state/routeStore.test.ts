import { describe, it, expect } from 'vitest';
import {
  routeReducer,
  initialRouteState,
  mergedShape,
  totalMeters,
  type RouteState,
  type Leg,
} from './routeStore';

function fakeLeg(from: { lat: number; lon: number }, to: { lat: number; lon: number }): Leg {
  return { shape: [from, to], meters: 100, maneuvers: [] };
}

/** A fully-routed 4-waypoint route (3 legs). */
function routedState(): RouteState {
  const pts = [
    { lat: 42.36, lon: -71.09 },
    { lat: 42.361, lon: -71.091 },
    { lat: 42.362, lon: -71.092 },
    { lat: 42.363, lon: -71.093 },
  ];
  let state = initialRouteState;
  for (const p of pts) state = routeReducer(state, { type: 'addWaypoint', point: p });
  for (let i = 0; i < 3; i++) {
    state = routeReducer(state, {
      type: 'legResolved',
      index: i,
      from: pts[i],
      to: pts[i + 1],
      leg: fakeLeg(pts[i], pts[i + 1]),
    });
  }
  return state;
}

describe('routeStore', () => {
  it('keeps legs.length === waypoints.length - 1', () => {
    const state = routedState();
    expect(state.waypoints).toHaveLength(4);
    expect(state.legs).toHaveLength(3);
  });

  it('adding a waypoint invalidates only the new trailing leg', () => {
    const before = routedState();
    const after = routeReducer(before, {
      type: 'addWaypoint',
      point: { lat: 42.364, lon: -71.094 },
    });

    const stale = after.legs.filter((l) => l === null);
    expect(stale).toHaveLength(1);
    // The pre-existing legs must survive untouched.
    expect(after.legs.slice(0, 3)).toEqual(before.legs);
  });

  it('dragging an interior waypoint invalidates exactly two legs', () => {
    const before = routedState();
    const after = routeReducer(before, {
      type: 'moveWaypoint',
      index: 1,
      point: { lat: 42.3615, lon: -71.0915 },
    });

    const staleIndices = after.legs
      .map((leg, i) => (leg === null ? i : -1))
      .filter((i) => i >= 0);

    // This is the whole point of per-leg storage: a drag costs two routing
    // requests, not one per leg.
    expect(staleIndices).toEqual([0, 1]);
    expect(after.legs[2]).not.toBeNull();
  });

  it('dragging an endpoint invalidates only one leg', () => {
    const before = routedState();
    const first = routeReducer(before, {
      type: 'moveWaypoint',
      index: 0,
      point: { lat: 42.3601, lon: -71.0901 },
    });
    expect(first.legs.filter((l) => l === null)).toHaveLength(1);

    const last = routeReducer(before, {
      type: 'moveWaypoint',
      index: 3,
      point: { lat: 42.3631, lon: -71.0931 },
    });
    expect(last.legs.filter((l) => l === null)).toHaveLength(1);
  });

  it('deleting an interior waypoint fuses its two legs into one', () => {
    const before = routedState();
    const after = routeReducer(before, { type: 'deleteWaypoint', index: 1 });

    expect(after.waypoints).toHaveLength(3);
    expect(after.legs).toHaveLength(2);
    expect(after.legs[0]).toBeNull(); // the fused leg needs routing
    expect(after.legs[1]).not.toBeNull(); // the untouched leg does not
  });

  it('deleting an endpoint drops its leg without invalidating others', () => {
    const before = routedState();
    const after = routeReducer(before, { type: 'deleteWaypoint', index: 3 });

    expect(after.waypoints).toHaveLength(3);
    expect(after.legs).toHaveLength(2);
    expect(after.legs.every((l) => l !== null)).toBe(true);
  });

  it('out-and-back mirrors geometry without requesting new legs', () => {
    const before = routedState();
    const after = routeReducer(before, { type: 'outAndBack' });

    expect(after.legs).toHaveLength(6);
    // No null slots means no follow-up routing requests are triggered.
    expect(after.legs.every((l) => l !== null)).toBe(true);
    expect(totalMeters(after.legs)).toBeCloseTo(2 * totalMeters(before.legs), 6);
    // Ends where it started.
    const shape = mergedShape(after.legs);
    expect(shape[shape.length - 1]).toEqual(before.waypoints[0]);
  });

  it('close-the-loop appends one leg back to the start', () => {
    const before = routedState();
    const after = routeReducer(before, { type: 'closeLoop' });

    expect(after.waypoints[after.waypoints.length - 1]).toEqual(before.waypoints[0]);
    expect(after.legs.filter((l) => l === null)).toHaveLength(1);
  });

  it('trims to an exact distance', () => {
    const before = routedState(); // 3 legs x 100 m
    const after = routeReducer(before, { type: 'trimTo', meters: 250 });

    expect(totalMeters(after.legs)).toBeCloseTo(250, 0);
    expect(after.legs.every((l) => l !== null)).toBe(true);
  });

  it('undo restores geometry without re-routing, and redo reverses it', () => {
    const before = routedState();
    const moved = routeReducer(before, {
      type: 'moveWaypoint',
      index: 1,
      point: { lat: 42.9, lon: -71.9 },
    });
    const undone = routeReducer(moved, { type: 'undo' });

    expect(undone.waypoints).toEqual(before.waypoints);
    // Undo must not leave stale slots, or it would trigger pointless requests.
    expect(undone.legs.every((l) => l !== null)).toBe(true);

    const redone = routeReducer(undone, { type: 'redo' });
    expect(redone.waypoints[1]).toEqual({ lat: 42.9, lon: -71.9 });
  });

  it('resolving a leg does not create an undo entry', () => {
    const state = routedState();
    const historyBefore = state.past.length;
    const after = routeReducer(state, {
      type: 'legResolved',
      index: 0,
      from: state.waypoints[0],
      to: state.waypoints[1],
      leg: fakeLeg(state.waypoints[0], state.waypoints[1]),
    });
    expect(after.past).toHaveLength(historyBefore);
  });

  it('discards a routing reply whose waypoint moved while it was in flight', () => {
    const before = routedState();
    const staleFrom = before.waypoints[1];
    const staleTo = before.waypoints[2];

    // The user drags waypoint 1 before the reply for leg 1 arrives.
    const moved = routeReducer(before, {
      type: 'moveWaypoint',
      index: 1,
      point: { lat: 42.5, lon: -71.5 },
    });

    const after = routeReducer(moved, {
      type: 'legResolved',
      index: 1,
      from: staleFrom,
      to: staleTo,
      leg: fakeLeg(staleFrom, staleTo),
    });

    // The stale reply must not populate the leg the user just invalidated.
    expect(after.legs[1]).toBeNull();
  });

  it('discards a routing reply whose index shifted after a delete', () => {
    const before = routedState();
    const staleFrom = before.waypoints[2];
    const staleTo = before.waypoints[3];

    const deleted = routeReducer(before, { type: 'deleteWaypoint', index: 0 });
    const after = routeReducer(deleted, {
      type: 'legResolved',
      index: 2,
      from: staleFrom,
      to: staleTo,
      leg: fakeLeg(staleFrom, staleTo),
    });

    // Index 2 no longer exists after the delete; nothing should change.
    expect(after.legs).toEqual(deleted.legs);
  });

  it('setStart begins the route when the map is empty', () => {
    const point = { lat: 42.3688, lon: -71.1109 };
    const after = routeReducer(initialRouteState, { type: 'setStart', point });

    expect(after.waypoints).toEqual([point]);
    expect(after.legs).toEqual([]);
  });

  it('setStart relocates the start of an existing route, re-routing one leg', () => {
    const before = routedState();
    const point = { lat: 42.3688, lon: -71.1109 };
    const after = routeReducer(before, { type: 'setStart', point });

    expect(after.waypoints[0]).toEqual(point);
    expect(after.waypoints).toHaveLength(4); // the rest of the route survives
    // Only the first leg touches waypoint 0.
    expect(after.legs[0]).toBeNull();
    expect(after.legs[1]).not.toBeNull();
    expect(after.legs[2]).not.toBeNull();
  });

  it('setStart is undoable', () => {
    const before = routedState();
    const moved = routeReducer(before, {
      type: 'setStart',
      point: { lat: 42.3688, lon: -71.1109 },
    });
    const undone = routeReducer(moved, { type: 'undo' });

    expect(undone.waypoints).toEqual(before.waypoints);
    expect(undone.legs.every((l) => l !== null)).toBe(true);
  });

  it('merged shape does not duplicate the point shared between legs', () => {
    const state = routedState();
    // 3 legs of 2 points each share 2 junctions: 6 - 2 = 4 points.
    expect(mergedShape(state.legs)).toHaveLength(4);
  });
});
