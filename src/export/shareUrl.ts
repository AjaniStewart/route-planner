import { decodePolyline, encodePolyline, type LatLng } from '../services/polyline';

/**
 * Route sharing with no backend.
 *
 * Only the *waypoints* go in the link, not the routed geometry: the recipient's
 * client re-routes them on load. A dozen waypoints encode to well under a
 * hundred characters, which keeps links pasteable into a message — embedding the
 * full shape would produce a URL thousands of characters long.
 */

const PARAM = 'r';

export function encodeRouteToHash(waypoints: LatLng[]): string {
  if (waypoints.length === 0) return '';
  return `#${PARAM}=${encodePolyline(waypoints, 6)}`;
}

export function decodeRouteFromHash(hash: string): LatLng[] | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;

  const params = new URLSearchParams(raw);
  const encoded = params.get(PARAM);
  if (!encoded) return null;

  try {
    const points = decodePolyline(encoded, 6);
    const valid = points.filter(
      (p) =>
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lon) &&
        Math.abs(p.lat) <= 90 &&
        Math.abs(p.lon) <= 180 &&
        // Reject Null Island. Corrupt input decodes to tiny deltas clustered
        // around 0,0, which passes a plain range check and would silently drop
        // the user in the Gulf of Guinea instead of reporting a broken link.
        !(Math.abs(p.lat) < 0.01 && Math.abs(p.lon) < 0.01),
    );
    return valid.length >= 2 ? valid : null;
  } catch {
    return null;
  }
}

export function buildShareUrl(waypoints: LatLng[]): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}${encodeRouteToHash(waypoints)}`;
}
