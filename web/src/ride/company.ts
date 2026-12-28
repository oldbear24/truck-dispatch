import type { Almanac, City, Driver, Trip, Truck } from '../api';
import type { RoutePoint } from '../api';
import { positionOn, reachedAt } from '../progress';

/** Whether a truck is on its way, so that somebody can come along. While it stands on the way, one can look at that, too. */
export const canRideAlong = ({ trip }: Pick<Truck, 'trip'>, now: number): boolean => trip !== null && now >= trip.departedAt && now < trip.arrivesAt;

/** The road that a truck is on now, which can be a detour, and the driving time that it has behind it there. */
export function rideOf({ legs, segments, detours }: Pick<Trip, 'legs' | 'segments' | 'detours'>, now: number): { routeId: string; driven: number } | null {
  const { leg, detour, driven } = reachedAt(segments, now);
  const road = detour === null ? legs[leg] : detours?.[detour];
  return road ? { routeId: road.routeId, driven } : null;
}

/** Whoever sits in the truck. Nobody knows the drivers of other companies, so they get any face, and always the same one. */
export function driverOf({ id, driver }: Pick<Truck, 'id' | 'driver'>, crew: readonly Driver[], isMine: boolean): Pick<Driver, 'face' | 'age'> {
  const known = isMine && driver ? crew.find((d) => d.id === driver.id) : undefined;
  return known ?? { face: (id * 2654435761) % 10_000, age: 28 + (id * 7) % 32 };
}

/** The weather of today where a truck is: that of the region of the next city. */
export function weatherAt(almanac: Almanac | null, cities: readonly City[], points: RoutePoint[], driven: number) {
  if (!almanac || cities.length === 0) return undefined;
  const [lon, lat] = positionOn(points, driven);
  const far = (c: City) => Math.hypot((c.lon - lon) * Math.cos((lat * Math.PI) / 180), c.lat - lat);
  const next = cities.reduce((a, b) => (far(b) < far(a) ? b : a));
  return almanac.regions.find((r) => r.cities.includes(next.id))?.today;
}
