import type { Almanac, City, Driver, RoutePoint, Truck } from '../api';

/** Whether a truck is on its way, so that somebody can come along. While it stands on the way, one can look at that, too. */
export const canRideAlong = ({ trip }: Pick<Truck, 'trip'>, now: number): boolean => trip !== null && now >= trip.departedAt && now < trip.arrivesAt;

/** Whether two ways are the same. A plan is worked out again when something happens, and mostly the road stays. Then the ride goes on. */
export const isSameWay = (a: readonly RoutePoint[], b: readonly RoutePoint[]): boolean =>
  a.length === b.length && a.every((p, i) => p[0] === b[i]![0] && p[1] === b[i]![1] && p[2] === b[i]![2]);

/** Whoever sits in the truck. Nobody knows the drivers of other companies, so they get any face, and always the same one. */
export function driverOf({ id, driver }: Pick<Truck, 'id' | 'driver'>, crew: readonly Driver[], isMine: boolean): Pick<Driver, 'face' | 'age'> {
  const known = isMine && driver ? crew.find((d) => d.id === driver.id) : undefined;
  return known ?? { face: (id * 2654435761) % 10_000, age: 28 + (id * 7) % 32 };
}

/** The weather of today where a truck is: that of the region of the next city. */
export function weatherAt(almanac: Almanac | null, cities: readonly City[], place: readonly [number, number] | undefined) {
  if (!almanac || !place || cities.length === 0) return undefined;
  const [lon, lat] = place;
  const far = (c: City) => Math.hypot((c.lon - lon) * Math.cos((lat * Math.PI) / 180), c.lat - lat);
  const next = cities.reduce((a, b) => (far(b) < far(a) ? b : a));
  return almanac.regions.find((r) => r.cities.includes(next.id))?.today;
}
