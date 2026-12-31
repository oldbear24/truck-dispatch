import type { Truck } from '../api';
import { stageAt } from '../progress';

/** The place to load or the stop where a vehicle stands now, or null while it drives or waits at the side of a road. */
export function spotOf({ trip, at, placeId }: Pick<Truck, 'trip' | 'at' | 'placeId'>, now: number): string | null {
  if (at) return at.stop.id;
  if (!trip) return placeId ?? null;
  const stage = trip.segments[stageAt(trip.segments, now)];
  if (!stage || stage.kind === 'drive') return null;
  if (stage.stop) return stage.stop.id;
  const leg = trip.legs[stage.leg];
  if (!leg || (stage.kind !== 'load' && stage.kind !== 'unload')) return null;
  // It stands at the start of its road, or at the end.
  return stage.kind === 'load' && stage.driveFrom === 0 ? leg.fromPlace : leg.toPlace;
}
