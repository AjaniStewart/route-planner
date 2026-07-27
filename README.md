# Route Planner

Draw a running route on a map and get distance, elevation, stop lights, surface,
and grade-adjusted splits. Click to place points; the line follows sidewalks and
paths rather than cutting straight lines across blocks.

```bash
npm install && npm run dev
```

Then open http://localhost:5174.

## Features

- **Address search** — type an address or place name to start your run there.
  Suggestions appear as you type, biased toward the area you are looking at.
  Choosing one drops the start point and flies the map to it; if a route is
  already drawn it relocates the start instead, re-routing only the first leg.
- **Snap-to-path drawing** — click to add points, drag to reshape, right-click to
  remove, `⌘Z` / `⇧⌘Z` to undo and redo.
- **Loop helpers** — close the loop, out-and-back, trim to an exact distance, or
  "out and back to N miles" (goes out half, then turns around).
- **Elevation** — smoothed profile with map-linked hover.
- **Stop lights** — signalized crossings with an estimated time spent waiting.
- **Surface** — paved / gravel / trail breakdown, plus how much runs on roads.
- **Splits** — grade-adjusted per-mile pace and predicted finish.
- **Water** — drinking fountains and restrooms, labelled by distance along the route.
- **Export** — GPX for a watch, a turn-by-turn cue sheet, and a share link that
  encodes the route in the URL.

Routes are saved in `localStorage`; share links carry the route itself, so
nothing needs a server.

## Data sources

No API keys, no accounts. All of these are free and CORS-enabled.

| Purpose | Source |
|---|---|
| Basemap | [OpenFreeMap](https://openfreemap.org) (Liberty style) |
| Pedestrian routing, elevation, surface | [Valhalla](https://valhalla1.openstreetmap.de) (FOSSGIS) |
| Traffic signals, water, restrooms | [Overpass](https://overpass-api.de) + mirrors |
| Address search | [Photon](https://photon.komoot.io) (komoot) |

Photon rather than Nominatim for geocoding, specifically because this is a
type-ahead box: Nominatim's usage policy prohibits autocomplete and caps callers
at one request per second, while Photon is built for search-as-you-type and
handles partial input. They return identical coordinates for the same address.

These are volunteer-run community servers. The app is deliberately frugal with
them — see *Request discipline* below — and please keep it that way.

## How it works

### Routes are stored per leg, not as one path

`RouteState` holds `waypoints` plus a parallel `legs` array, where `legs[i]`
connects `waypoints[i]` to `waypoints[i+1]`. A `null` slot means "needs routing".

This is the decision everything else rests on: dragging waypoint `i` invalidates
only legs `i-1` and `i`, so an edit costs two routing requests no matter how long
the route is. Storing one merged path would re-route the entire run on every
drag. Both `src/state/routeStore.test.ts` and a browser check confirm the
two-request behaviour.

### Request discipline

- Leg routing fires only on discrete edits (click, drop, delete).
- Elevation, surface, and POI lookups are deferred until the route is complete
  and has been still for 400 ms.
- Shapes are decimated to ~50 m spacing before being sent anywhere.
- Overpass responses are cached in `localStorage` for three days, and three
  mirrors are tried before giving up.
- Address search debounces at 320 ms, needs three characters, and aborts
  superseded requests, so a typed query costs roughly one lookup.

### Numbers that are easy to get wrong

Three measurements here are deliberately not the naive implementation, because
the naive version produces confidently wrong output:

**Elevation gain** (`src/analysis/elevation.ts`) — summing every positive delta
between terrain samples overstates gain by 2–3×, because a metre of DEM noise per
sample gets rectified into fake climbing. The profile is resampled to a uniform
10 m grid, smoothed over a 120 m window, and accumulated with a 2 m hysteresis
threshold. The cost is that a single sharp summit reads a few metres low.

**Stop lights** (`src/analysis/interruptions.ts`) — OSM maps one intersection as
several nodes. On Massachusetts Avenue, a single crossing appears as a
`direction=forward` / `direction=backward` pair 37 m apart, while genuinely
distinct intersections on the same route are 119 m or more apart. Nodes are
clustered at 40 m, which separates those two cases.

**Road crossings** (`src/analysis/surface.ts`) — Valhalla splits one crossing
into several short edges; a measured Cambridge route produced 24 edges for 13
actual crossings. Contiguous runs are collapsed into one event each.

**Profile distances** (`src/services/valhalla.ts`) — elevation is sampled on a
decimated shape, and Valhalla's own `range` values measure that simplified line,
which cuts corners and came out ~6 % short. Distances are therefore recomputed
along the full route, so the splits table and predicted finish match the reported
distance.

Grade adjustment uses the Minetti (2002) energy-cost-of-running polynomial,
clamped to the ±45 % gradient range it was fitted over.

## Tests

```bash
npm test
```

Covers polyline decoding against real Valhalla output, the leg-invalidation
rules, elevation smoothing, signal clustering, GPX validity, and share-link
round-trips. `npm run typecheck` runs TypeScript with no emit.

## Known limits

- "Make it 5 miles" trims or mirrors a route you have already drawn. Generating a
  novel loop of a given length from a start point is a much harder problem and is
  not implemented.
- Out-and-back mirrors existing geometry, so the return half has no turn-by-turn
  text in the cue sheet.
- A crossing split by a median island can still count as two.
- Surface, lighting, and signal coverage are only as good as OSM in your area.
