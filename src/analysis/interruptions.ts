import type { Poi } from '../services/overpass';
import type { LatLng } from '../services/polyline';
import { haversine, projectOntoPath } from '../services/geo';

/**
 * Turn raw traffic-signal nodes into an honest "how much will this route break
 * my rhythm" number.
 *
 * The critical correction: OSM models a signalized intersection as several
 * nodes — commonly one per approach plus separate crossing nodes — so counting
 * raw nodes reports three or four lights where a runner experiences one. Nodes
 * are clustered before they are counted.
 */

/**
 * Signal nodes closer than this belong to the same intersection.
 *
 * Calibrated against real OSM data rather than guessed. On Massachusetts Avenue
 * in Cambridge, one intersection is mapped as a pair of nodes tagged
 * `traffic_signals:direction=forward` and `=backward` sitting 37 m apart — the
 * two approaches to a single crossing. A 30 m radius split that pair and
 * reported two lights where a runner meets one. Distinct intersections on the
 * same route were 119 m apart or more, so 40 m separates the two cases with room
 * to spare.
 */
const CLUSTER_RADIUS_M = 40;

/**
 * Expected wait at a red light, in seconds. A runner arrives at a random point
 * in the cycle, so the mean wait is roughly half the cycle length; ~40s cycles
 * are typical for urban pedestrian crossings.
 */
const EXPECTED_WAIT_S = 20;

/** POIs beyond this distance from the line are alongside, not on, the route. */
const ON_ROUTE_OFFSET_M = 25;

export interface Crossing {
  /** Distance along the route, in meters. */
  distanceAlongM: number;
  lat: number;
  lon: number;
  /** How many OSM nodes collapsed into this one crossing. */
  nodeCount: number;
}

export interface InterruptionStats {
  crossings: Crossing[];
  /** Estimated seconds spent standing still. */
  expectedWaitS: number;
}

export const EMPTY_INTERRUPTION_STATS: InterruptionStats = {
  crossings: [],
  expectedWaitS: 0,
};

/**
 * Cluster signal nodes into crossings and place each along the route.
 *
 * Single-link clustering by distance: each node either joins an existing nearby
 * cluster or starts a new one. Intersections are far enough apart in practice
 * that this is stable without anything more elaborate.
 */
export function computeInterruptions(
  pois: Poi[],
  shape: LatLng[],
  cumulative: number[],
): InterruptionStats {
  if (shape.length < 2) return EMPTY_INTERRUPTION_STATS;

  const signals = pois.filter((p) => p.kind === 'traffic_signals');
  if (signals.length === 0) return EMPTY_INTERRUPTION_STATS;

  const clusters: Array<{ members: Poi[] }> = [];

  for (const signal of signals) {
    const existing = clusters.find((c) =>
      c.members.some(
        (m) =>
          haversine(
            { lat: m.lat, lon: m.lon },
            { lat: signal.lat, lon: signal.lon },
          ) <= CLUSTER_RADIUS_M,
      ),
    );
    if (existing) existing.members.push(signal);
    else clusters.push({ members: [signal] });
  }

  const crossings: Crossing[] = [];

  for (const cluster of clusters) {
    const lat = cluster.members.reduce((s, m) => s + m.lat, 0) / cluster.members.length;
    const lon = cluster.members.reduce((s, m) => s + m.lon, 0) / cluster.members.length;

    const { distanceAlongM, offsetM } = projectOntoPath({ lat, lon }, shape, cumulative);
    // A light the route merely passes near is not a light the runner waits at.
    if (offsetM > ON_ROUTE_OFFSET_M) continue;

    crossings.push({
      distanceAlongM,
      lat,
      lon,
      nodeCount: cluster.members.length,
    });
  }

  crossings.sort((a, b) => a.distanceAlongM - b.distanceAlongM);

  return {
    crossings,
    expectedWaitS: crossings.length * EXPECTED_WAIT_S,
  };
}

/** Place non-signal POIs (water, toilets) at their distance along the route. */
export interface RoutePoi extends Poi {
  distanceAlongM: number;
}

export function placePois(
  pois: Poi[],
  shape: LatLng[],
  cumulative: number[],
  kinds: Poi['kind'][],
): RoutePoi[] {
  if (shape.length < 2) return [];

  return pois
    .filter((p) => kinds.includes(p.kind))
    .map((p) => {
      const { distanceAlongM, offsetM } = projectOntoPath(
        { lat: p.lat, lon: p.lon },
        shape,
        cumulative,
      );
      return { ...p, distanceAlongM, offsetM };
    })
    .filter((p) => p.offsetM <= ON_ROUTE_OFFSET_M)
    .sort((a, b) => a.distanceAlongM - b.distanceAlongM);
}
