import type { Freight, Leg, Trip } from './api';
import { reachedAt } from './progress';

/** A leg of a trip, or of a plan whose road the server may not know yet. */
export type Drive = Omit<Leg, 'routeId'> & { routeId: string | null };

/** The road of an offer, before the server has planned a trip for a truck. */
export const driveOf = ({ fromPlace, toPlace, routeId, meters }: Freight): Drive => ({ fromPlace, toPlace, routeId, meters, loaded: true });

/** The empty drive to the first load, if a trip begins with one. A trip without any load has none. */
export function approachOf<T extends Drive>(legs: T[]): T | null {
  const [first] = legs;
  return first && !first.loaded && legs.some((l) => l.loaded) ? first : null;
}

/** All that a truck drives without the load, also to a trailer that it needs for it. */
export const emptyMeters = (legs: readonly Drive[]) => legs.reduce((sum, l) => sum + (l.loaded ? 0 : l.meters), 0);

/** The vehicle brings a load to the nearest city that the player has given up. Nobody pays for it any more, and the penalty is known. */
export const isGivenUp = ({ cargo, reward, income }: Pick<Trip, 'cargo' | 'reward' | 'income'>): boolean => cargo !== null && reward === null && income !== null && income < 0;

/** What a vehicle still has to drive from a moment on. */
export function metersAhead({ legs, segments }: Pick<Trip, 'legs' | 'segments'>, now: number): number {
  const drives = segments.filter((s) => s.kind === 'drive' && s.detour == null);
  return drives.filter((s) => s.startsAt >= now).reduce((sum, s) => {
    // On a leg that it leaves early, the driving time at its end is not known, but then all of that is behind it.
    const whole = Math.max(...drives.filter((d) => d.leg === s.leg).map((d) => d.driveTo));
    return sum + ((s.driveTo - s.driveFrom) / Math.max(1, whole)) * legs[s.leg]!.meters;
  }, 0);
}

/** Whether a truck still drives to its load. It can have several empty drives, when it fetches a trailer first. */
export const isFetching = ({ legs, segments }: Pick<Trip, 'legs' | 'segments'>, now: number) =>
  reachedAt(segments, now).leg < legs.findIndex((l) => l.loaded);

const mainLegs = (legs: Drive[]) => {
  const loaded = legs.filter((l) => l.loaded);
  return loaded.length ? loaded : legs;
};

/** The road that counts: with a load on it, or all of it if the truck drives empty. */
export const mainMeters = (legs: Drive[]) => mainLegs(legs).reduce((sum, l) => sum + l.meters, 0);

/** Where the first load waits and where the last one goes, or where an empty trip starts and ends. */
export function endsOf(legs: Drive[]): { from: string | null; to: string | null } {
  const main = mainLegs(legs);
  return { from: main[0]?.fromPlace ?? null, to: main.at(-1)?.toPlace ?? null };
}
