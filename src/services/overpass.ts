import type { LatLng } from './polyline';
import { decimate } from './geo';

/**
 * Overpass client for on-route points of interest.
 *
 * Two hard-won constraints shape this module:
 *
 * 1. `node(around: R, lat,lon, lat,lon, ...)` filters to a *corridor along the
 *    polyline*, not a bounding box. That distinction is the whole reason the
 *    stop-light count reflects the route rather than the neighborhood.
 * 2. The public instance is frequently overloaded (it returned a 504 during
 *    development). Mirror fallback and caching are correctness requirements, not
 *    optimizations — without them the panel just hangs.
 */

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/** Corridor half-width. Wide enough for signals across a divided road. */
const CORRIDOR_M = 20;

/** Spacing of the anchor points defining the corridor. */
const ANCHOR_SPACING_M = 50;

const CACHE_PREFIX = 'rp:overpass:';
const CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000; // OSM signal data changes slowly.

export type PoiKind = 'traffic_signals' | 'drinking_water' | 'toilets';

export interface Poi {
  id: number;
  kind: PoiKind;
  lat: number;
  lon: number;
  name?: string;
}

interface OverpassResponse {
  elements: Array<{
    type: string;
    id: number;
    lat?: number;
    lon?: number;
    center?: { lat: number; lon: number };
    tags?: Record<string, string>;
  }>;
}

function buildQuery(anchors: LatLng[]): string {
  const coords = anchors
    .map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`)
    .join(',');
  const around = `around:${CORRIDOR_M},${coords}`;

  // One union fetches all three POI types in a single round trip.
  return [
    '[out:json][timeout:25];',
    '(',
    `node(${around})["highway"="traffic_signals"];`,
    `node(${around})["amenity"="drinking_water"];`,
    `node(${around})["amenity"="toilets"];`,
    ');',
    'out body;',
  ].join('');
}

function classify(tags: Record<string, string> | undefined): PoiKind | null {
  if (!tags) return null;
  if (tags.highway === 'traffic_signals') return 'traffic_signals';
  if (tags.amenity === 'drinking_water') return 'drinking_water';
  if (tags.amenity === 'toilets') return 'toilets';
  return null;
}

function cacheKey(query: string): string {
  // Cheap stable hash; the query text already encodes the route corridor.
  let hash = 0;
  for (let i = 0; i < query.length; i++) {
    hash = (hash * 31 + query.charCodeAt(i)) | 0;
  }
  return `${CACHE_PREFIX}${hash}`;
}

function readCache(key: string): Poi[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { at, pois } = JSON.parse(raw) as { at: number; pois: Poi[] };
    if (Date.now() - at > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return pois;
  } catch {
    return null;
  }
}

function writeCache(key: string, pois: Poi[]): void {
  try {
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), pois }));
  } catch {
    // Quota exceeded or storage disabled — caching is best-effort by design.
  }
}

export class OverpassError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OverpassError';
  }
}

/**
 * Fetch traffic signals, drinking water and toilets along a route.
 * Tries each mirror in turn; only throws once all of them fail.
 */
export async function fetchRoutePois(
  shape: LatLng[],
  signal?: AbortSignal,
): Promise<Poi[]> {
  if (shape.length < 2) return [];

  const anchors = decimate(shape, ANCHOR_SPACING_M);
  const query = buildQuery(anchors);
  const key = cacheKey(query);

  const cached = readCache(key);
  if (cached) return cached;

  let lastError: unknown = null;

  for (const mirror of MIRRORS) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const res = await fetch(mirror, {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
      });
      if (!res.ok) {
        lastError = new Error(`${mirror} returned ${res.status}`);
        continue;
      }

      const data = (await res.json()) as OverpassResponse;
      const pois: Poi[] = [];
      for (const el of data.elements ?? []) {
        const kind = classify(el.tags);
        if (!kind) continue;
        const lat = el.lat ?? el.center?.lat;
        const lon = el.lon ?? el.center?.lon;
        if (lat === undefined || lon === undefined) continue;
        pois.push({ id: el.id, kind, lat, lon, name: el.tags?.name });
      }

      writeCache(key, pois);
      return pois;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      lastError = err;
    }
  }

  throw new OverpassError(
    `Could not reach any Overpass mirror (${(lastError as Error)?.message ?? 'unknown error'}).`,
  );
}
