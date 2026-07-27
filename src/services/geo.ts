import type { LatLng } from './polyline';

const EARTH_RADIUS_M = 6371008.8;

/** Great-circle distance in meters. */
export function haversine(a: LatLng, b: LatLng): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Cumulative distance in meters at each point along a path. */
export function cumulativeDistances(points: LatLng[]): number[] {
  const out: number[] = new Array(points.length);
  let total = 0;
  out[0] = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversine(points[i - 1], points[i]);
    out[i] = total;
  }
  return out;
}

export function pathLength(points: LatLng[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversine(points[i - 1], points[i]);
  return total;
}

/**
 * Reduce a path to points spaced at least `spacingM` apart, always keeping the
 * endpoints.
 *
 * Every downstream API (height, trace_attributes, Overpass) is a free community
 * instance billed in goodwill, and a 10-mile route carries thousands of shape
 * points. Sending them raw produces enormous request bodies and slow queries, so
 * decimation is a prerequisite for every outbound call, not an optimization.
 */
export function decimate(points: LatLng[], spacingM: number): LatLng[] {
  return decimateIndices(points, spacingM).map((i) => points[i]);
}

/**
 * Indices of the points `decimate` would keep.
 *
 * Callers that need to relate a sampled point back to its position along the
 * *full* path need the index, not just the coordinate. Elevation is the case
 * that matters: a decimated line cuts corners and is measurably shorter than the
 * route it came from, so distances measured along it would compress the whole
 * profile.
 */
export function decimateIndices(points: LatLng[], spacingM: number): number[] {
  if (points.length <= 2) return points.map((_, i) => i);

  const out: number[] = [0];
  let accumulated = 0;

  for (let i = 1; i < points.length - 1; i++) {
    accumulated += haversine(points[i - 1], points[i]);
    if (accumulated >= spacingM) {
      out.push(i);
      accumulated = 0;
    }
  }

  out.push(points.length - 1);
  return out;
}

/**
 * Perpendicular distance in meters from point `p` to segment `a`-`b`.
 * Uses a local equirectangular projection, which is accurate well past the
 * scale of any running route.
 */
export function distanceToSegment(p: LatLng, a: LatLng, b: LatLng): number {
  const toRad = Math.PI / 180;
  const latRef = (a.lat + b.lat) / 2;
  const mPerDegLat = 111132.92;
  const mPerDegLon = 111412.84 * Math.cos(latRef * toRad);

  const px = (p.lon - a.lon) * mPerDegLon;
  const py = (p.lat - a.lat) * mPerDegLat;
  const bx = (b.lon - a.lon) * mPerDegLon;
  const by = (b.lat - a.lat) * mPerDegLat;

  const lenSq = bx * bx + by * by;
  if (lenSq === 0) return Math.hypot(px, py);

  const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  return Math.hypot(px - t * bx, py - t * by);
}

/**
 * Distance along a path (meters) at which a point most closely approaches it,
 * plus that closest approach distance.
 *
 * This is how off-route POIs get placed on the elevation chart and described as
 * "water at 2.4 mi".
 */
export function projectOntoPath(
  point: LatLng,
  path: LatLng[],
  cumulative: number[],
): { distanceAlongM: number; offsetM: number } {
  let bestOffset = Infinity;
  let bestAlong = 0;

  for (let i = 1; i < path.length; i++) {
    const offset = distanceToSegment(point, path[i - 1], path[i]);
    if (offset < bestOffset) {
      bestOffset = offset;
      const segLen = cumulative[i] - cumulative[i - 1];
      const fraction = segLen === 0 ? 0 : fractionAlong(point, path[i - 1], path[i]);
      bestAlong = cumulative[i - 1] + fraction * segLen;
    }
  }

  return { distanceAlongM: bestAlong, offsetM: bestOffset };
}

function fractionAlong(p: LatLng, a: LatLng, b: LatLng): number {
  const toRad = Math.PI / 180;
  const latRef = (a.lat + b.lat) / 2;
  const mPerDegLat = 111132.92;
  const mPerDegLon = 111412.84 * Math.cos(latRef * toRad);

  const px = (p.lon - a.lon) * mPerDegLon;
  const py = (p.lat - a.lat) * mPerDegLat;
  const bx = (b.lon - a.lon) * mPerDegLon;
  const by = (b.lat - a.lat) * mPerDegLat;

  const lenSq = bx * bx + by * by;
  if (lenSq === 0) return 0;
  return Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
}

/** Point at a given distance along a path, interpolating within the segment. */
export function pointAtDistance(
  path: LatLng[],
  cumulative: number[],
  distanceM: number,
): LatLng {
  if (path.length === 0) return { lat: 0, lon: 0 };
  if (distanceM <= 0) return path[0];
  const total = cumulative[cumulative.length - 1];
  if (distanceM >= total) return path[path.length - 1];

  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] <= distanceM) lo = mid;
    else hi = mid;
  }

  const segLen = cumulative[hi] - cumulative[lo];
  const t = segLen === 0 ? 0 : (distanceM - cumulative[lo]) / segLen;
  return {
    lat: path[lo].lat + t * (path[hi].lat - path[lo].lat),
    lon: path[lo].lon + t * (path[hi].lon - path[lo].lon),
  };
}

/** Truncate a path to an exact target length, interpolating the final point. */
export function truncatePath(
  path: LatLng[],
  cumulative: number[],
  targetM: number,
): LatLng[] {
  if (targetM <= 0) return [path[0]];
  const total = cumulative[cumulative.length - 1];
  if (targetM >= total) return [...path];

  const out: LatLng[] = [];
  for (let i = 0; i < path.length; i++) {
    if (cumulative[i] <= targetM) out.push(path[i]);
    else break;
  }
  out.push(pointAtDistance(path, cumulative, targetM));
  return out;
}

export function boundsOf(points: LatLng[]): [number, number, number, number] {
  let minLat = Infinity;
  let minLon = Infinity;
  let maxLat = -Infinity;
  let maxLon = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }
  return [minLat, minLon, maxLat, maxLon];
}
