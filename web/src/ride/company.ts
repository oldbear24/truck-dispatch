import type { Almanac, City, Driver, RoutePoint, Segment, ServiceTruck, Trailer, TrailerKind, Truck, YardOnMap } from '../api';
import { trailerLike } from '../garage/catalogue/trailers';
import type { Vehicle } from '../garage/catalogue/vehicles';
import type { ServiceLook } from '../garage/models/service';
import { cargoOn } from '../trailers/trailers';
import { trailerOf } from '../yard/vehicle';
import type { RideStage } from './stages';

/** Whether a truck is on its way, so that somebody can come along. While it stands on the way, one can look at that, too. */
export const canRideAlong = ({ trip }: Pick<Truck, 'trip'>, now: number): boolean => trip !== null && now >= trip.departedAt && now < trip.arrivesAt;
/** The same for the link to it: one can also look at a truck that rests beside the road. */
export const hasRide = (truck: Pick<Truck, 'trip' | 'at'>, now: number): boolean => canRideAlong(truck, now) || !!truck.at?.routeId;

/** Whether two ways are the same. A plan is worked out again when something happens, and mostly the road stays. Then the ride goes on. */
export const isSameWay = (a: readonly RoutePoint[], b: readonly RoutePoint[]): boolean =>
  a.length === b.length && a.every((p, i) => p[0] === b[i]![0] && p[1] === b[i]![1] && p[2] === b[i]![2]);

/** Whoever sits in the truck. Nobody knows the drivers of other companies, so they get any face, and always the same one. */
export function driverOf({ id, driver }: Pick<Truck, 'id' | 'driver'>, crew: readonly Driver[], isMine: boolean): Pick<Driver, 'face' | 'age'> {
  const known = isMine && driver ? crew.find((d) => d.id === driver.id) : undefined;
  return known ?? { face: (id * 2654435761) % 10_000, age: 28 + (id * 7) % 32 };
}

/** The kind that stays when a truck changes its trailer. Nobody knows that of other companies, so it is a normal one. */
export function leavesOf({ trip, trailer }: Pick<Truck, 'trip' | 'trailer'>, trailers: readonly Trailer[] | null, isMine: boolean): TrailerKind | null {
  if (!isMine) return trailer === 'curtain' ? null : 'curtain';
  const id = trip?.trailer?.leaves ?? null;
  // One that is not there any more was sold in the meantime. That is mostly a normal one.
  return id === null ? null : trailers?.find((t) => t.id === id)?.kind ?? 'curtain';
}

const middle = ({ startsAt, endsAt }: Segment) => (startsAt + endsAt) / 2;

/** What is behind a truck at a moment. It changes in the middle of the stage in which that happens, like the cargo that one can see. */
export function pulledAt(truck: Pick<Truck, 'trip' | 'trailer' | 'trailerPlate'>, vehicle: Vehicle, leaves: TrailerKind | null, now: number): Vehicle | null {
  const { trip, trailer, trailerPlate } = truck;
  if (trailer === undefined) return trailerOf(vehicle); // a server from before trailers
  const stage = (kind: Segment['kind']) => trip?.segments.find((s) => s.kind === kind);
  const [swap, load, unload] = [stage('swap'), stage('load'), stage('unload')];
  // On the way to another trailer, the old one is still behind the truck, and the server says so.
  const isOther = swap !== undefined && !trip?.fetches && now < middle(swap);
  const kind = isOther ? leaves : trailer;
  if (kind === null) return null;
  const isLoaded = trip?.cargo != null && (!load || now >= middle(load)) && (!unload || now < middle(unload));
  // The number plate is that of the trailer after a change.
  return { ...trailerLike(kind, vehicle, isLoaded ? cargoOn(trip.cargo) : undefined), ...(trailerPlate && !isOther && { plate: trailerPlate }) };
}

/** The region of the next city. */
function regionAt(almanac: Almanac | null, cities: readonly City[], place: readonly [number, number] | undefined) {
  if (!almanac || !place || cities.length === 0) return undefined;
  const [lon, lat] = place;
  const far = (c: City) => Math.hypot((c.lon - lon) * Math.cos((lat * Math.PI) / 180), c.lat - lat);
  const next = cities.reduce((a, b) => (far(b) < far(a) ? b : a));
  return almanac.regions.find((r) => r.cities.includes(next.id));
}
/** The weather of today where a truck is. */
export const weatherAt = (almanac: Almanac | null, cities: readonly City[], place: readonly [number, number] | undefined) => regionAt(almanac, cities, place)?.today;
/** What people expect there of the next day. The clouds follow from that, and so they never tell more than the forecast. */
export const expectedAt = (almanac: Almanac | null, cities: readonly City[], place: readonly [number, number] | undefined) => regionAt(almanac, cities, place)?.forecast?.[0]?.kind;

/** The service truck of a company that helps a broken vehicle, as it looks, and when it is there. Null when a hired one comes. */
export function helpOf({ id, companyId }: Pick<Truck, 'id' | 'companyId'>, helpers: readonly ServiceTruck[], yards: readonly Pick<YardOnMap, 'companyId' | 'colours'>[] | null): { look: ServiceLook; thereAt: number; readyAt: number } | null {
  const helper = helpers.find(({ job }) => job?.truckId === id);
  if (!helper) return null;
  const colours = yards?.find((y) => y.companyId === helper.companyId)?.colours;
  return { look: { kind: helper.companyId === companyId ? 'own' : 'neighbour', name: helper.name, sign: helper.companyName, ...(colours && { colours }), ...(helper.plate && { plate: helper.plate }) }, thereAt: helper.job!.thereAt, readyAt: helper.job!.readyAt };
}

/** The stages of a ride with the service truck that really comes. */
export const withHelp = (stages: readonly RideStage[], help: ReturnType<typeof helpOf>): readonly RideStage[] =>
  (help ? stages.map((s) => (s.kind === 'repair' && s.startsAt <= help.thereAt && s.endsAt >= help.thereAt ? { ...s, help: help.look, helpAt: help.thereAt } : s)) : stages);
