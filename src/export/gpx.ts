import type { LatLng } from '../services/polyline';
import type { ElevationSample } from '../services/valhalla';
import { cumulativeDistances } from '../services/geo';

/**
 * GPX 1.1 track export, for loading a planned route onto a watch.
 *
 * Elevation is interpolated from the sampled profile onto every track point:
 * Garmin and Coros both use `<ele>` for climb previews, and a track without it
 * shows a flat course regardless of the terrain.
 */

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function elevationInterpolator(profile: ElevationSample[]): (d: number) => number | null {
  if (profile.length === 0) return () => null;

  return (distanceM: number) => {
    if (distanceM <= profile[0].distanceM) return profile[0].elevationM;
    const last = profile[profile.length - 1];
    if (distanceM >= last.distanceM) return last.elevationM;

    let lo = 0;
    let hi = profile.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (profile[mid].distanceM <= distanceM) lo = mid;
      else hi = mid;
    }

    const span = profile[hi].distanceM - profile[lo].distanceM;
    const t = span === 0 ? 0 : (distanceM - profile[lo].distanceM) / span;
    return profile[lo].elevationM + t * (profile[hi].elevationM - profile[lo].elevationM);
  };
}

export function buildGpx(
  name: string,
  shape: LatLng[],
  profile: ElevationSample[],
): string {
  const cumulative = cumulativeDistances(shape);
  const elevationAt = elevationInterpolator(profile);

  const points = shape
    .map((p, i) => {
      const ele = elevationAt(cumulative[i]);
      const eleTag = ele === null ? '' : `<ele>${ele.toFixed(1)}</ele>`;
      return `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${eleTag}</trkpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Route Planner" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${escapeXml(name)}</name>
    <time>${new Date().toISOString()}</time>
  </metadata>
  <trk>
    <name>${escapeXml(name)}</name>
    <type>running</type>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>
`;
}

export function downloadGpx(name: string, shape: LatLng[], profile: ElevationSample[]): void {
  const blob = new Blob([buildGpx(name, shape, profile)], {
    type: 'application/gpx+xml',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^\w-]+/g, '-').toLowerCase() || 'route'}.gpx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
