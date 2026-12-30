import type { Trip, Truck } from './api';

/** The trips that the player's trucks were on when the page last heard of them, by truck. */
export type Running = ReadonlyMap<number, Trip>;

export interface Arrival {
  trip: Trip;
  /** The truck afterwards. It may be on its next trip already, or stand at a stop, because the player has stopped it. */
  truck: Truck;
}

/** A trip that is over before its end was stopped in the city where it stood. The player has just done that and needs no message. */
const early = 2_000;

/** After a lost connection, only what arrived this recently still counts as news. */
const recent = 60_000;

/**
 * Compares a message about the player's trucks with what was known before. A
 * trip counts as finished once, when its truck is no longer on it. A page that
 * has just been loaded knows no trips, so it has no old ones to report.
 */
export function findArrivals(running: Running, trucks: Truck[], now: number, isReconnected: boolean): { running: Running; arrivals: Arrival[] } {
  const after = new Map(running);
  const arrivals: Arrival[] = [];
  for (const truck of trucks) {
    const trip = running.get(truck.id);
    const isCutShort = trip !== undefined && !truck.at && now < trip.arrivesAt - early;
    if (trip && trip.id !== truck.trip?.id && !isCutShort && !(isReconnected && now - trip.arrivesAt > recent)) arrivals.push({ trip, truck });
    if (truck.trip) after.set(truck.id, truck.trip);
    else after.delete(truck.id);
  }
  return { running: after, arrivals };
}
