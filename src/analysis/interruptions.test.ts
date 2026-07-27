import { describe, it, expect } from 'vitest';
import { computeInterruptions } from './interruptions';
import { countCrossingEvents } from './surface';
import { cumulativeDistances } from '../services/geo';
import type { Poi } from '../services/overpass';
import type { RouteEdge } from '../services/valhalla';

/**
 * Massachusetts Avenue through Cambridge, traced through the real signal
 * positions returned by Overpass for this corridor. Using the true line matters:
 * the on-route filter rejects signals more than 25 m off the path, so a
 * straight-line approximation would discard the very nodes under test.
 */
const shape = [
  { lat: 42.36015, lon: -71.09488 },
  { lat: 42.36083, lon: -71.096 },
  { lat: 42.3618, lon: -71.09763 },
  { lat: 42.36296, lon: -71.09961 },
  { lat: 42.36387, lon: -71.10112 },
  { lat: 42.36408, lon: -71.10147 },
  { lat: 42.36509, lon: -71.10317 },
];
const cumulative = cumulativeDistances(shape);

function signal(id: number, lat: number, lon: number): Poi {
  return { id, kind: 'traffic_signals', lat, lon };
}

describe('signal clustering', () => {
  it('merges the forward/backward node pair of one intersection', () => {
    // These are the real coordinates of a single Massachusetts Avenue
    // intersection, mapped by OSM as two nodes 37 m apart tagged
    // traffic_signals:direction=forward and =backward.
    const pois = [signal(1, 42.36408, -71.10147), signal(2, 42.36387, -71.10112)];
    const stats = computeInterruptions(pois, shape, cumulative);

    expect(stats.crossings).toHaveLength(1);
    expect(stats.crossings[0].nodeCount).toBe(2);
  });

  it('keeps genuinely separate intersections apart', () => {
    // The nearest distinct intersections on that route are ~119 m apart.
    const pois = [signal(1, 42.36083, -71.096), signal(2, 42.3618, -71.09763)];
    const stats = computeInterruptions(pois, shape, cumulative);
    expect(stats.crossings).toHaveLength(2);
  });

  it('collapses a four-node intersection into one crossing', () => {
    // The classic case: one node per approach.
    const pois = [
      signal(1, 42.36296, -71.09961),
      signal(2, 42.36299, -71.09965),
      signal(3, 42.36293, -71.09957),
      signal(4, 42.36301, -71.09958),
    ];
    const stats = computeInterruptions(pois, shape, cumulative);
    expect(stats.crossings).toHaveLength(1);
    expect(stats.crossings[0].nodeCount).toBe(4);
  });

  it('ignores signals the route only passes near', () => {
    // ~400 m off the line: a light on a parallel street, not one we wait at.
    const pois = [signal(1, 42.3655, -71.0925)];
    const stats = computeInterruptions(pois, shape, cumulative);
    expect(stats.crossings).toHaveLength(0);
  });

  it('estimates wait time from the crossing count', () => {
    const pois = [signal(1, 42.36083, -71.096), signal(2, 42.3618, -71.09763)];
    const stats = computeInterruptions(pois, shape, cumulative);
    expect(stats.expectedWaitS).toBe(40); // 2 crossings x 20 s expected wait
  });

  it('orders crossings by distance along the route', () => {
    const pois = [signal(1, 42.3618, -71.09763), signal(2, 42.36083, -71.096)];
    const stats = computeInterruptions(pois, shape, cumulative);
    expect(stats.crossings[0].distanceAlongM).toBeLessThan(
      stats.crossings[1].distanceAlongM,
    );
  });
});

describe('crossing events', () => {
  const edge = (use: string, lengthM = 5): RouteEdge => ({ use, lengthM });

  it('collapses a crossing fragmented into several short edges', () => {
    // Valhalla splits one road crossing into consecutive 3 m pieces.
    const edges = [
      edge('footway', 40),
      edge('pedestrian_crossing', 3),
      edge('pedestrian_crossing', 3),
      edge('pedestrian_crossing', 3),
      edge('footway', 60),
    ];
    expect(countCrossingEvents(edges)).toBe(1);
  });

  it('counts separate crossings separately', () => {
    const edges = [
      edge('pedestrian_crossing'),
      edge('footway', 80),
      edge('pedestrian_crossing'),
      edge('pedestrian_crossing'),
      edge('footway', 80),
      edge('pedestrian_crossing'),
    ];
    expect(countCrossingEvents(edges)).toBe(3);
  });

  it('handles routes with no crossings at all', () => {
    expect(countCrossingEvents([edge('footway', 100), edge('road', 200)])).toBe(0);
    expect(countCrossingEvents([])).toBe(0);
  });
});
