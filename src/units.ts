/**
 * Unit handling. Everything internal is metric; conversion happens only at
 * display time so no computation has to care which toggle is set.
 */

export type UnitSystem = 'imperial' | 'metric';

const M_PER_MILE = 1609.344;
const M_PER_FT = 0.3048;

export function splitLengthM(units: UnitSystem): number {
  return units === 'imperial' ? M_PER_MILE : 1000;
}

export function distanceLabel(units: UnitSystem): string {
  return units === 'imperial' ? 'mi' : 'km';
}

export function elevationLabel(units: UnitSystem): string {
  return units === 'imperial' ? 'ft' : 'm';
}

export function toDistance(meters: number, units: UnitSystem): number {
  return units === 'imperial' ? meters / M_PER_MILE : meters / 1000;
}

export function fromDistance(value: number, units: UnitSystem): number {
  return units === 'imperial' ? value * M_PER_MILE : value * 1000;
}

export function toElevation(meters: number, units: UnitSystem): number {
  return units === 'imperial' ? meters / M_PER_FT : meters;
}

export function formatDistance(meters: number, units: UnitSystem, digits = 2): string {
  return `${toDistance(meters, units).toFixed(digits)} ${distanceLabel(units)}`;
}

export function formatElevation(meters: number, units: UnitSystem): string {
  return `${Math.round(toElevation(meters, units))} ${elevationLabel(units)}`;
}

/** Seconds as m:ss, or h:mm:ss once it runs past an hour. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Pace as m:ss, without a unit suffix. */
export function formatPace(secondsPerUnit: number): string {
  if (!Number.isFinite(secondsPerUnit) || secondsPerUnit <= 0) return '—';
  const total = Math.round(secondsPerUnit);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Parse "8:30" or "8" into seconds. Returns null when unparseable. */
export function parsePace(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = /^(\d+)(?::([0-5]?\d))?$/.exec(trimmed);
  if (!match) return null;
  const minutes = Number(match[1]);
  const seconds = match[2] ? Number(match[2]) : 0;
  const total = minutes * 60 + seconds;
  return total > 0 ? total : null;
}
