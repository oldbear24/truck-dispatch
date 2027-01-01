import type { Segment, Trip, Truck } from '../api';
import { stageAt } from '../progress';

/** Where a vehicle stands: the place to load or the stop. How long it is there already, and how long it stays, in milliseconds. */
export interface Stay { spot: string; since: number; left: number }

function spotIn({ legs }: Trip, { kind, stop, leg, driveFrom }: Segment): string | null {
  if (kind === 'drive') return null;
  if (stop) return stop.id;
  const road = legs[leg];
  if (!road || (kind !== 'load' && kind !== 'unload')) return null;
  // It stands at the start of its road, or at the end.
  return kind === 'load' && driveFrom === 0 ? road.fromPlace : road.toPlace;
}

/** Null while it drives or waits at the side of a road. */
export function stayOf({ trip, at, placeId }: Pick<Truck, 'trip' | 'at' | 'placeId'>, now: number): Stay | null {
  if (at) return { spot: at.stop.id, since: now - at.since, left: Infinity };
  if (!trip) return placeId ? { spot: placeId, since: Infinity, left: Infinity } : null;
  const { segments } = trip;
  const i = stageAt(segments, now);
  const spot = segments[i] ? spotIn(trip, segments[i]) : null;
  if (spot === null) return null;
  // It can load and then rest at the same place.
  let [from, to] = [i, i];
  while (from > 0 && spotIn(trip, segments[from - 1]!) === spot) from--;
  while (to < segments.length - 1 && spotIn(trip, segments[to + 1]!) === spot) to++;
  return { spot, since: from === 0 ? Infinity : now - segments[from]!.startsAt, left: to === segments.length - 1 ? Infinity : segments[to]!.endsAt - now };
}

export const spotOf = (truck: Pick<Truck, 'trip' | 'at' | 'placeId'>, now: number): string | null => stayOf(truck, now)?.spot ?? null;
