import { describe, it, expect } from 'vitest';
import { decodePolyline, encodePolyline } from './polyline';

describe('polyline6', () => {
  it('decodes a real Valhalla shape near the requested endpoints', () => {
    // Captured from valhalla1.openstreetmap.de for a walk between two points in
    // Cambridge, MA. The decoded ends must land on the requested coordinates.
    const shape =
      'stmxoAn}frfClDdJb@fAcCpFcB~CeBdDqBjDgAdCgC|Ea@v@]n@eApB[l@m@';
    const points = decodePolyline(shape, 6);

    expect(points.length).toBeGreaterThan(5);
    expect(points[0].lat).toBeCloseTo(42.3601, 3);
    expect(points[0].lon).toBeCloseTo(-71.0942, 3);
    // Every point should be inside the Cambridge/Boston area, which fails loudly
    // if precision 5 is used by mistake.
    for (const p of points) {
      expect(p.lat).toBeGreaterThan(42.3);
      expect(p.lat).toBeLessThan(42.4);
      expect(p.lon).toBeGreaterThan(-71.2);
      expect(p.lon).toBeLessThan(-71.0);
    }
  });

  it('round-trips through encode/decode', () => {
    const original = [
      { lat: 42.3601, lon: -71.0942 },
      { lat: 42.362, lon: -71.098 },
      { lat: 42.3656, lon: -71.103 },
    ];
    const decoded = decodePolyline(encodePolyline(original, 6), 6);
    expect(decoded).toHaveLength(3);
    decoded.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(original[i].lat, 6);
      expect(p.lon).toBeCloseTo(original[i].lon, 6);
    });
  });

  it('handles negative deltas and empty input', () => {
    expect(decodePolyline('', 6)).toEqual([]);
    const pts = [
      { lat: 42.5, lon: -71.5 },
      { lat: 42.4, lon: -71.6 },
    ];
    const decoded = decodePolyline(encodePolyline(pts, 6), 6);
    expect(decoded[1].lat).toBeCloseTo(42.4, 6);
    expect(decoded[1].lon).toBeCloseTo(-71.6, 6);
  });
});
