import { decodePolyline, type LatLng } from './polyline';
import { cumulativeDistances, decimate, decimateIndices } from './geo';

/**
 * Client for the public FOSSGIS Valhalla instance.
 *
 * This is a free community server. Every call here is deliberately shaped to be
 * cheap: legs are routed individually (so a waypoint drag costs two requests,
 * not a full re-route) and shapes are decimated before the height and attribute
 * endpoints see them.
 */
const BASE = 'https://valhalla1.openstreetmap.de';

/** Spacing for shapes sent to /height and /trace_attributes. */
const SAMPLE_SPACING_M = 50;

export class ValhallaError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'ValhallaError';
  }
}

async function call<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const url = `${BASE}${path}?json=${encodeURIComponent(JSON.stringify(body))}`;
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ValhallaError('Could not reach the routing service.');
  }
  if (!res.ok) {
    throw new ValhallaError(
      res.status === 400
        ? 'No walking route found between those points.'
        : `Routing service error (${res.status}).`,
      res.status,
    );
  }
  return (await res.json()) as T;
}

export interface Maneuver {
  instruction: string;
  streetNames?: string[];
  lengthM: number;
  beginShapeIndex: number;
}

export interface RoutedLeg {
  shape: LatLng[];
  meters: number;
  maneuvers: Maneuver[];
}

interface ValhallaRouteResponse {
  trip: {
    legs: Array<{
      shape: string;
      summary: { length: number };
      maneuvers: Array<{
        instruction: string;
        street_names?: string[];
        length: number;
        begin_shape_index: number;
      }>;
    }>;
  };
}

/** Route a single pedestrian leg between two points. */
export async function routeLeg(
  from: LatLng,
  to: LatLng,
  signal?: AbortSignal,
): Promise<RoutedLeg> {
  const data = await call<ValhallaRouteResponse>(
    '/route',
    {
      locations: [
        { lat: from.lat, lon: from.lon },
        { lat: to.lat, lon: to.lon },
      ],
      costing: 'pedestrian',
      // Kilometers throughout the data layer; display units convert at the edge.
      directions_options: { units: 'kilometers' },
    },
    signal,
  );

  const leg = data.trip?.legs?.[0];
  if (!leg) throw new ValhallaError('No walking route found between those points.');

  return {
    shape: decodePolyline(leg.shape, 6),
    meters: leg.summary.length * 1000,
    maneuvers: (leg.maneuvers ?? []).map((m) => ({
      instruction: m.instruction,
      streetNames: m.street_names,
      lengthM: m.length * 1000,
      beginShapeIndex: m.begin_shape_index,
    })),
  };
}

export interface ElevationSample {
  distanceM: number;
  elevationM: number;
}

interface ValhallaHeightResponse {
  range_height: Array<[number, number]>;
}

/**
 * Sample terrain elevation along a route.
 *
 * `range: true` makes Valhalla return [cumulativeDistance, height] pairs, so the
 * profile arrives already keyed to distance and needs no re-derivation.
 */
export async function fetchElevation(
  shape: LatLng[],
  signal?: AbortSignal,
): Promise<ElevationSample[]> {
  if (shape.length < 2) return [];

  const indices = decimateIndices(shape, SAMPLE_SPACING_M);
  const sampled = indices.map((i) => shape[i]);

  const data = await call<ValhallaHeightResponse>(
    '/height',
    {
      range: true,
      shape: sampled.map((p) => ({ lat: p.lat, lon: p.lon })),
    },
    signal,
  );

  // Distances are taken along the FULL route, not along the decimated line we
  // sent. Valhalla's own `range` values measure the simplified shape, which cuts
  // every corner and came out ~6% short on a real Cambridge route — enough to
  // compress the splits table and under-predict a finish time by nearly a
  // minute. Only the elevations come from the response.
  const cumulative = cumulativeDistances(shape);

  return (data.range_height ?? [])
    .map(([, elevationM], i) => ({
      distanceM: cumulative[indices[i]] ?? 0,
      elevationM,
    }))
    .filter(
      (s, i) =>
        s.elevationM !== null &&
        // Valhalla returns a large negative sentinel where it has no data.
        s.elevationM > -32000 &&
        indices[i] !== undefined,
    );
}

export interface RouteEdge {
  surface?: string;
  use?: string;
  roadClass?: string;
  lengthM: number;
  names?: string[];
}

interface ValhallaTraceResponse {
  edges?: Array<{
    surface?: string;
    use?: string;
    road_class?: string;
    length: number;
    names?: string[];
  }>;
}

/**
 * Per-edge OSM attributes along the route.
 *
 * One call covers three features: the surface breakdown, crossing detection
 * (`use === 'pedestrian_crossing'`), and street names for the cue sheet.
 */
export async function fetchRouteAttributes(
  shape: LatLng[],
  signal?: AbortSignal,
): Promise<RouteEdge[]> {
  if (shape.length < 2) return [];
  const sampled = decimate(shape, SAMPLE_SPACING_M);

  const data = await call<ValhallaTraceResponse>(
    '/trace_attributes',
    {
      shape: sampled.map((p) => ({ lat: p.lat, lon: p.lon })),
      costing: 'pedestrian',
      shape_match: 'map_snap',
      filters: {
        attributes: [
          'edge.surface',
          'edge.road_class',
          'edge.length',
          'edge.use',
          'edge.names',
        ],
        action: 'include',
      },
    },
    signal,
  );

  return (data.edges ?? []).map((e) => ({
    surface: e.surface,
    use: e.use,
    roadClass: e.road_class,
    lengthM: (e.length ?? 0) * 1000,
    names: e.names,
  }));
}
