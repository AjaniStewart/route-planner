import type { LatLng } from '../services/polyline';

/**
 * Saved routes, in localStorage.
 *
 * Only waypoints are persisted, not routed geometry — the same reasoning as the
 * share links. Storage stays small, and a saved route picks up any OSM
 * improvements the next time it is opened.
 */

const KEY = 'rp:routes';

export interface SavedRoute {
  id: string;
  name: string;
  waypoints: LatLng[];
  /** Cached for the list view so opening a route isn't required to see it. */
  distanceM: number;
  gainM: number;
  savedAt: number;
}

export function listRoutes(): SavedRoute[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedRoute[];
    return Array.isArray(parsed) ? parsed.sort((a, b) => b.savedAt - a.savedAt) : [];
  } catch {
    return [];
  }
}

function persist(routes: SavedRoute[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(routes));
  } catch {
    // Storage full or disabled; saving is best-effort.
  }
}

export function saveRoute(
  name: string,
  waypoints: LatLng[],
  distanceM: number,
  gainM: number,
): SavedRoute {
  const route: SavedRoute = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || 'Untitled route',
    waypoints,
    distanceM,
    gainM,
    savedAt: Date.now(),
  };
  persist([route, ...listRoutes()]);
  return route;
}

export function deleteRoute(id: string): void {
  persist(listRoutes().filter((r) => r.id !== id));
}
