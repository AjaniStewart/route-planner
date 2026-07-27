import type { LatLng } from './polyline';

/**
 * Address search, via Photon.
 *
 * Photon is chosen over Nominatim specifically because this is a type-ahead box.
 * Nominatim's usage policy forbids autocomplete outright and caps callers at one
 * request per second; Photon is purpose-built for search-as-you-type and handles
 * partial input ("brattle st camb") correctly. Both are free and CORS-enabled,
 * and they return identical coordinates for the same address.
 *
 * It is still a donated public service, so callers debounce, require a few
 * characters before querying, ask for a handful of results, and abort superseded
 * requests.
 */

const ENDPOINT = 'https://photon.komoot.io/api/';

/** Shorter queries match half the planet and waste a request. */
export const MIN_QUERY_LENGTH = 3;

const RESULT_LIMIT = 6;

export interface GeocodeResult {
  id: string;
  /** Primary line — a place name, or a street address. */
  label: string;
  /** Secondary line — locality and region. */
  detail: string;
  lat: number;
  lon: number;
  /** Coarse category, shown as a badge to tell a bus stop from a building. */
  kind: string;
}

interface PhotonProperties {
  name?: string;
  housenumber?: string;
  street?: string;
  city?: string;
  district?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country?: string;
  osm_id?: number;
  osm_key?: string;
  osm_value?: string;
  type?: string;
}

interface PhotonResponse {
  features?: Array<{
    geometry: { coordinates: [number, number] };
    properties: PhotonProperties;
  }>;
}

export class GeocodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeocodeError';
  }
}

function streetLine(p: PhotonProperties): string {
  if (!p.street) return '';
  return p.housenumber ? `${p.housenumber} ${p.street}` : p.street;
}

/** Primary label: a named place if there is one, otherwise the street address. */
function buildLabel(p: PhotonProperties): string {
  if (p.name) return p.name;
  const street = streetLine(p);
  if (street) return street;
  return p.city ?? p.state ?? p.country ?? 'Unnamed place';
}

/** Secondary line, skipping anything already shown in the label. */
function buildDetail(p: PhotonProperties, label: string): string {
  const parts: string[] = [];
  const street = streetLine(p);
  if (street && street !== label) parts.push(street);

  const locality = p.city ?? p.district ?? p.county;
  if (locality && locality !== label) parts.push(locality);
  if (p.state && p.state !== locality) parts.push(p.state);
  if (p.postcode) parts.push(p.postcode);
  // Country only when it is not the obvious one for the region shown.
  if (p.country && !p.state) parts.push(p.country);

  return parts.join(', ');
}

/**
 * Human-readable category. Photon's `osm_value` is the useful discriminator —
 * it separates a cinema from a bus stop from a plain building.
 */
function buildKind(p: PhotonProperties): string {
  if (p.osm_key === 'place' || p.type === 'city') return 'place';
  if (p.osm_value === 'bus_stop') return 'bus stop';
  if (p.osm_key === 'highway') return 'street';
  if (p.osm_value && p.osm_value !== 'yes') return p.osm_value.replace(/_/g, ' ');
  if (p.housenumber) return 'address';
  return p.osm_key ?? 'place';
}

/**
 * Search for a place or address.
 *
 * `near` biases ranking toward the current map view, so "main street" finds the
 * one the runner is looking at rather than one on another continent.
 */
export async function searchAddress(
  query: string,
  near?: LatLng | null,
  signal?: AbortSignal,
): Promise<GeocodeResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < MIN_QUERY_LENGTH) return [];

  const params = new URLSearchParams({
    q: trimmed,
    limit: String(RESULT_LIMIT),
  });
  if (near) {
    params.set('lat', near.lat.toFixed(4));
    params.set('lon', near.lon.toFixed(4));
  }

  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}?${params}`, { signal });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new GeocodeError('Could not reach the address search service.');
  }

  if (!res.ok) throw new GeocodeError(`Address search failed (${res.status}).`);

  const data = (await res.json()) as PhotonResponse;

  const seen = new Set<string>();
  const results: GeocodeResult[] = [];

  for (const feature of data.features ?? []) {
    const p = feature.properties;
    const [lon, lat] = feature.geometry?.coordinates ?? [];
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;

    const label = buildLabel(p);
    const detail = buildDetail(p, label);

    // Photon frequently returns the same address as several OSM objects
    // (building, office, entrance). Collapse them so the list stays useful.
    const dedupeKey = `${label}|${detail}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      id: `${p.osm_id ?? `${lat},${lon}`}-${results.length}`,
      label,
      detail,
      lat,
      lon,
      kind: buildKind(p),
    });
  }

  return results;
}
