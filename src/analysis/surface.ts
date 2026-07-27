import type { RouteEdge } from '../services/valhalla';

/**
 * Surface composition of a route, from Valhalla's per-edge OSM `surface` tag.
 *
 * Valhalla reports a graded vocabulary (paved_smooth, compacted, gravel, path,
 * ...). Runners care about a coarser question — can I wear road shoes? — so the
 * grades collapse into three buckets.
 */
export type SurfaceClass = 'paved' | 'gravel' | 'trail' | 'unknown';

const SURFACE_CLASSES: Record<string, SurfaceClass> = {
  paved_smooth: 'paved',
  paved: 'paved',
  paved_rough: 'paved',
  compacted: 'gravel',
  dirt: 'trail',
  gravel: 'gravel',
  path: 'trail',
  impassable: 'trail',
};

export const SURFACE_LABELS: Record<SurfaceClass, string> = {
  paved: 'Paved',
  gravel: 'Gravel',
  trail: 'Trail',
  unknown: 'Unknown',
};

export interface SurfaceBreakdown {
  class: SurfaceClass;
  meters: number;
  fraction: number;
}

export function computeSurfaceBreakdown(edges: RouteEdge[]): SurfaceBreakdown[] {
  const totals = new Map<SurfaceClass, number>();
  let total = 0;

  for (const edge of edges) {
    const cls = SURFACE_CLASSES[edge.surface ?? ''] ?? 'unknown';
    totals.set(cls, (totals.get(cls) ?? 0) + edge.lengthM);
    total += edge.lengthM;
  }

  if (total === 0) return [];

  return [...totals.entries()]
    .map(([cls, meters]) => ({ class: cls, meters, fraction: meters / total }))
    .sort((a, b) => b.meters - a.meters);
}

/**
 * Share of the route on roads rather than footways or paths.
 *
 * `use` distinguishes footway/path/pedestrian_crossing from road, which is a
 * better proxy for "am I running in traffic" than road_class alone.
 */
export function roadFraction(edges: RouteEdge[]): number {
  let roadM = 0;
  let total = 0;
  for (const edge of edges) {
    total += edge.lengthM;
    if (edge.use === 'road' || edge.use === 'ramp' || edge.use === 'turn_channel') {
      roadM += edge.lengthM;
    }
  }
  return total === 0 ? 0 : roadM / total;
}

/**
 * Number of times the route crosses a road, signalized or not.
 *
 * Counting edges tagged `pedestrian_crossing` badly overcounts: Valhalla splits
 * a single crossing into several short edges, and a measured route across
 * Cambridge produced 24 such edges for 13 actual crossings, with individual
 * fragments as short as 2 m. Contiguous runs of crossing edges are therefore
 * collapsed into one event each.
 *
 * A crossing interrupted by a median island can still register as two runs; that
 * residual overcount is small and errs toward caution.
 */
export function countCrossingEvents(edges: RouteEdge[]): number {
  let events = 0;
  let inCrossing = false;

  for (const edge of edges) {
    const isCrossing = edge.use === 'pedestrian_crossing';
    if (isCrossing && !inCrossing) events++;
    inCrossing = isCrossing;
  }

  return events;
}
