import type { Leg } from '../state/routeStore';
import type { LegSlot } from '../state/routeStore';

/**
 * Turn-by-turn cue sheet.
 *
 * Valhalla already returns human-readable instruction text and street names per
 * maneuver, so this only has to stitch legs together and convert each maneuver's
 * position into a distance from the start.
 */

export interface Cue {
  distanceM: number;
  instruction: string;
  streetNames?: string[];
}

export function buildCueSheet(legs: LegSlot[]): Cue[] {
  const cues: Cue[] = [];
  let offsetM = 0;

  for (const slot of legs) {
    if (!slot) continue;
    const leg = slot as Leg;

    let withinLegM = 0;
    for (const maneuver of leg.maneuvers) {
      // Valhalla emits a terminal "you have arrived" maneuver per leg; on an
      // intermediate leg that is just noise between two connected segments.
      const isArrival = /arriv/i.test(maneuver.instruction);
      if (!isArrival || slot === legs[legs.length - 1]) {
        cues.push({
          distanceM: offsetM + withinLegM,
          instruction: maneuver.instruction,
          streetNames: maneuver.streetNames,
        });
      }
      withinLegM += maneuver.lengthM;
    }

    offsetM += leg.meters;
  }

  return cues;
}

export function buildCueSheetText(cues: Cue[], format: (meters: number) => string): string {
  return cues.map((cue) => `${format(cue.distanceM).padStart(9)}  ${cue.instruction}`).join('\n');
}
