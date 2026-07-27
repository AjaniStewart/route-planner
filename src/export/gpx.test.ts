import { describe, it, expect } from 'vitest';
import { buildGpx } from './gpx';
import { decodeRouteFromHash, encodeRouteToHash } from './shareUrl';
import { buildCueSheet } from './cuesheet';
import type { Leg } from '../state/routeStore';

const shape = [
  { lat: 42.3601, lon: -71.0942 },
  { lat: 42.362, lon: -71.098 },
  { lat: 42.3656, lon: -71.103 },
];

// Sampled every 50 m, as Valhalla's /height returns it.
const profile = [
  { distanceM: 0, elevationM: 3 },
  { distanceM: 500, elevationM: 8 },
  { distanceM: 983, elevationM: 5 },
];

describe('GPX export', () => {
  const gpx = buildGpx('Charles River Loop', shape, profile);

  it('emits one trkpt per shape point', () => {
    expect(gpx.match(/<trkpt /g)).toHaveLength(shape.length);
  });

  it('gives every point an elevation', () => {
    // A track without <ele> shows a flat course on a Garmin regardless of terrain.
    expect(gpx.match(/<ele>/g)).toHaveLength(shape.length);
  });

  it('interpolates elevation between profile samples', () => {
    const elevations = [...gpx.matchAll(/<ele>([\d.]+)<\/ele>/g)].map((m) => Number(m[1]));
    expect(elevations[0]).toBeCloseTo(3, 1);
    // The track's own length differs slightly from the profile's, so the tail
    // lands near rather than exactly on the final sample.
    expect(elevations[elevations.length - 1]).toBeCloseTo(5, 0);
    // The middle point sits between the endpoints, not clamped to one of them.
    expect(elevations[1]).toBeGreaterThan(3);
    expect(elevations[1]).toBeLessThanOrEqual(8);
  });

  it('declares the GPX 1.1 namespace', () => {
    expect(gpx).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(gpx).toContain('http://www.topografix.com/GPX/1/1');
    expect(gpx).toContain('<trkseg>');
  });

  it('escapes names that would otherwise break the XML', () => {
    const nasty = buildGpx('Sunday <long> & "hilly"', shape, profile);
    expect(nasty).toContain('Sunday &lt;long&gt; &amp; &quot;hilly&quot;');
    expect(nasty).not.toMatch(/<name>Sunday <long>/);
  });

  it('handles a route with no elevation data', () => {
    const bare = buildGpx('No elevation', shape, []);
    expect(bare.match(/<trkpt /g)).toHaveLength(shape.length);
    expect(bare).not.toContain('<ele>');
  });
});

describe('share links', () => {
  it('round-trips waypoints through the URL hash', () => {
    const restored = decodeRouteFromHash(encodeRouteToHash(shape));
    expect(restored).toHaveLength(3);
    restored!.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(shape[i].lat, 5);
      expect(p.lon).toBeCloseTo(shape[i].lon, 5);
    });
  });

  it('stays short enough to paste', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      lat: 42.36 + i * 0.001,
      lon: -71.09 - i * 0.001,
    }));
    // Encoding waypoints rather than routed geometry is what keeps this small.
    expect(encodeRouteToHash(many).length).toBeLessThan(120);
  });

  it('rejects junk instead of producing coordinates off the globe', () => {
    expect(decodeRouteFromHash('')).toBeNull();
    expect(decodeRouteFromHash('#r=')).toBeNull();
    expect(decodeRouteFromHash('#other=abc')).toBeNull();
    expect(decodeRouteFromHash('#r=!!!!!!!!!!')).toBeNull();
  });
});

describe('cue sheet', () => {
  const leg = (instructions: string[], meters: number): Leg => ({
    shape,
    meters,
    maneuvers: instructions.map((instruction, i) => ({
      instruction,
      lengthM: meters / instructions.length,
      beginShapeIndex: i,
    })),
  });

  it('accumulates distance across legs', () => {
    const cues = buildCueSheet([
      leg(['Head north on Vassar Street', 'Turn left onto Massachusetts Avenue'], 400),
      leg(['Turn right onto Main Street', 'You have arrived'], 600),
    ]);

    expect(cues[0].distanceM).toBe(0);
    expect(cues[1].distanceM).toBe(200);
    // Second leg's cues are offset by the first leg's full length.
    expect(cues[2].distanceM).toBe(400);
  });

  it('drops the arrival note on intermediate legs only', () => {
    const cues = buildCueSheet([
      leg(['Head north', 'You have arrived at your destination'], 400),
      leg(['Turn right', 'You have arrived at your destination'], 600),
    ]);
    const arrivals = cues.filter((c) => /arriv/i.test(c.instruction));
    expect(arrivals).toHaveLength(1);
  });

  it('ignores legs that have not routed yet', () => {
    expect(buildCueSheet([null, null])).toEqual([]);
  });
});
