import type { City, Freight, NextLoad, Order, PlanStep, Trailer, TrailerKind, Truck, VehicleType } from './api';
import { cityBeside, isSpecial } from './cards/special';
import { flat } from './drawing';
import { isWithoutDriver } from './people/crew';
import { freeIn } from './trailers/trailers';

/** The city where a truck stands, or where its trip ends. */
export const cityOf = (t: Truck): string | null => t.cityId ?? t.trip?.to ?? null;

/** The place in that city. It is not known for the end of a trip from before cities had places. */
export const placeOf = (t: Truck): string | null => t.placeId ?? t.trip?.legs.at(-1)?.toPlace ?? null;

/** So many loads can wait for a truck after its trip. A server from before the plan for the day takes only two. */
export const mostNext = (t: Truck): number => (t.steps ? 3 : 2);

/** What a truck does after its trip, one after the other: loads and empty drives. A drive has no cargo, as on every other trip. */
export type Planned = Omit<NextLoad, 'cargo' | 'tonnes'> & Partial<Pick<PlanStep, 'step' | 'time'>> & Pick<PlanStep, 'kind' | 'restsUntil' | 'opensMarket'> & { cargo: string | null; tonnes: number | null };
export function stepsOf(t: Truck): Planned[] {
  if (t.steps) return t.steps.map((s) => (s.kind === 'drive' ? { ...s, cargo: null, tonnes: null } : s));
  return [t.next, t.next && t.afterNext].flatMap((l) => (l ? [{ ...l, kind: 'load' as const, restsUntil: null, opensMarket: true }] : []));
}

/** The loads that a truck takes after its trip, in their order. */
export const nextLoads = (t: Truck): NextLoad[] => t.steps?.filter((s) => s.kind === 'load') ?? [t.next, t.next && t.afterNext].filter((l) => l !== null && l !== undefined);

/** It stands in a city and waits for the next step of its plan. Until then, it takes no other order. */
export const waitsForStep = (t: Truck): Planned | null => (!t.trip && !t.at && stepsOf(t)[0]) || null;

/** Where a truck is when it has done everything that is planned, and when that is. It is 0 for a parked truck. */
export function endOf(t: Truck): { city: string | null; place: string | null; at: number } {
  const last = stepsOf(t).at(-1);
  return last ? { city: last.to, place: last.legs.at(-1)?.toPlace ?? null, at: last.arrivesAt } : { city: cityOf(t), place: placeOf(t), at: t.trip?.arrivesAt ?? 0 };
}

/** What a truck pulls when it has done everything that is planned. Undefined on a server from before trailers. */
export function trailerAfter(t: Truck): TrailerKind | null | undefined {
  const last = stepsOf(t).at(-1) ?? t.trip;
  return last?.trailer === undefined ? t.trailer : last.trailer?.kind ?? null;
}

/** How a truck gets the trailer for a load: it pulls the right one by then, it takes one that stands there, or it cannot. */
export type Pull = { kind: 'has' } | { kind: 'takes'; trailer: Trailer } | { kind: 'missing'; /** Where free ones stand. */ stands: string[]; hasAny: boolean };

/** @param trailers Null on a server from before trailers, where every truck can take every load. */
export function pullFor(t: Truck, { trailer: needs }: Pick<Freight, 'trailer'>, trailers: readonly Trailer[] | null): Pull {
  if (!needs || !trailers || t.type !== 'truck' || trailerAfter(t) === undefined || trailerAfter(t) === needs) return { kind: 'has' };
  const [first] = freeIn(trailers, needs, endOf(t).city);
  if (first) return { kind: 'takes', trailer: first };
  const all = trailers.filter((o) => o.kind === needs);
  return { kind: 'missing', stands: [...new Set(all.flatMap((o) => (o.truckId === null && o.reservedBy === null ? o.cityId ?? [] : [])))], hasAny: all.length > 0 };
}

/** A city shows its freight while a truck of the player is there or on its way, also with a next load, but not with a third one. Soonest first. Some trips show their goal only later, see stop/later.ts. */
export function visibleCities(fleet: Truck[]): Set<string> {
  const stops = fleet.flatMap((t) => [...(t.trip?.opensMarket === false ? [] : [{ city: cityOf(t), at: t.trip?.arrivesAt ?? 0 }]), ...stepsOf(t).filter((s) => s.opensMarket).map((s) => ({ city: s.to, at: s.arrivesAt }))]);
  return new Set(stops.sort((a, b) => a.at - b.at).flatMap((s) => s.city ?? []));
}

/** What the map shows. The player can hide other companies, but never the own trucks. */
export const trucksOnMap = (trucks: Truck[], companyId: number, withRivals: boolean) =>
  withRivals ? trucks : trucks.filter((t) => t.companyId === companyId);

/**
 * Parked trucks stand in a row above their city, or above their place when the
 * map shows places. This is the number of each one in it, the own trucks first.
 */
export function rowsOf(trucks: Truck[], companyId: number, withPlaces: boolean): Map<number, number> {
  const waiting = new Map<string, number>();
  const rows = new Map<number, number>();
  for (const { id, cityId, placeId } of trucks.toSorted((a, b) => Number(b.companyId === companyId) - Number(a.companyId === companyId))) {
    if (cityId === null) continue;
    const at = (withPlaces && placeId) || cityId;
    const n = waiting.get(at) ?? 0;
    waiting.set(at, n + 1);
    rows.set(id, n);
  }
  return rows;
}

/** Those that can drive. A vehicle in a museum still belongs to the company, but it gets no load and has no sign on the map. */
export const onlyDriving = (trucks: Truck[]): Truck[] => (trucks.some((t) => t.isShown) ? trucks.filter((t) => !t.isShown) : trucks);

/** Changes with every departure, every arrival, every next load and every goal that opens later, also when the visible cities stay the same. */
export const whereabouts = (fleet: Truck[]) => fleet.map((t) => [t.id, t.trip?.id ?? t.cityId, t.trip?.opensMarket === false ? 'hidden' : '', ...stepsOf(t).map((s) => s.step ?? s.freightId)].join(':')).join();

/**
 * The open offers of the given cities. A city without offers has an empty
 * list, and a city that is missing is one that nobody asked about.
 */
export function offersByCity(offers: Freight[], cities: Iterable<string>, now: number): Map<string, Freight[]> {
  const found = new Map([...cities].map((c): [string, Freight[]] => [c, []]));
  for (const f of offers) if (f.expiresAt > now) found.get(f.from)?.push(f);
  return found;
}

/** Whether a vehicle can fetch loads in a city that the player sees. A truck drives there empty if it has to, but a van only takes what waits where it is. */
export const canFetchIn = (t: Truck, city: string) => t.type === 'truck' || endOf(t).city === city;

/** Also when it has to fetch the trailer in another city first. */
const canPull = (pull: Pull) => pull.kind !== 'missing' || pull.stands.length > 0;

/** The loads that a vehicle of the player can take. The others in sight are for the wrong type, for a trailer that is not there, or too far away for a van. */
export function usableOffers(byCity: ReadonlyMap<string, Freight[]>, fleet: Truck[], trailers: readonly Trailer[] | null = null): Map<string, Freight[]> {
  return new Map([...byCity].map(([city, offers]) => [city, offers.filter((f) => fleet.some((t) => t.type === f.vehicle && canFetchIn(t, city) && canPull(pullFor(t, f, trailers))))]));
}

/** Where a parked truck can drive without a load, with the one that has the shortest way. The nearest city comes first, as the crow flies. */
export function emptyGoals(cities: City[], fleet: Truck[]): { city: City; truck: Truck }[] {
  const spots = new Map(cities.map((c) => [c.id, flat([c.lon, c.lat])]));
  return cities.flatMap((city) => {
    const goal = spots.get(city.id)!;
    const ways = fleet.flatMap((truck) => {
      const at = truck.at && !truck.at.load ? flat([truck.at.stop.lon, truck.at.stop.lat]) : (truck.cityId !== city.id || isSpecial(truck.placeId)) && spots.get(truck.cityId ?? '');
      return at ? [{ city, truck, far: Math.hypot(at.x - goal.x, at.y - goal.y) }] : [];
    });
    return ways.sort((a, b) => a.far - b.far).slice(0, 1);
  }).sort((a, b) => a.far - b.far);
}

/** How a truck could carry out an order. */
export type Fit =
  /** With emptyFrom, the truck is in that city, and drives to the load without pay first. */
  | { kind: 'now'; emptyFrom?: string }
  /** The truck can take it after everything that is planned already. */
  | { kind: 'next'; at: number; emptyFrom?: string }
  /** The van stands in another city, and would need an empty trip of its own. */
  | { kind: 'away'; city: string }
  /** The van will arrive in another city. */
  | { kind: 'elsewhere'; city: string }
  /** It has as many next loads as possible. */
  | { kind: 'taken' }
  /** It stands still until the next step of its plan begins, and takes no other order before. */
  | { kind: 'waits'; until: number }
  /** It waits at the road, and its load is still on it. */
  | { kind: 'loaded' }
  /** Empty trips cannot be booked ahead. */
  | { kind: 'onRoad'; until: number }
  | { kind: 'there' }
  /** It stands where the load is, but nobody sits in it. */
  | { kind: 'noDriver' }
  /** The load needs another trailer, and no free one stands where the truck begins. */
  | { kind: 'noTrailer'; needs: TrailerKind; stands: string[]; hasAny: boolean; isNext: boolean; /** The truck begins there, if the load is in another city. */ begins?: string }
  /** The load is for another type of vehicle. */
  | { kind: 'wrongType'; needs: VehicleType };

export const canTake = (fit: Fit) => fit.kind === 'now' || fit.kind === 'next';
/** It can take the load after it has fetched a trailer in another city. */
export const canFetchFor = (fit: Fit) => fit.kind === 'noTrailer' && fit.stands.length > 0;
/** The city from which the truck would have to drive to the load empty, if there is one. */
export const emptyFrom = (fit: Fit): string | null => ('emptyFrom' in fit ? fit.emptyFrom ?? null : null);
/** It can take the load, and will be in the city where that waits anyway. */
export const isReadyFor = (fit: Fit) => canTake(fit) && emptyFrom(fit) === null;

export function fitOf(truck: Truck, order: Order, trailers: readonly Trailer[] | null = null): Fit {
  const { type, cityId, trip } = truck;
  if ('freight' in order && order.freight.vehicle !== type) return { kind: 'wrongType', needs: order.freight.vehicle };
  if (order.fetch && type !== 'truck') return { kind: 'wrongType', needs: 'truck' };
  if (truck.at?.load) return { kind: 'loaded' };
  const beside = 'to' in order ? cityBeside(order.to) : null;
  if (beside !== null && type !== 'van') return { kind: 'wrongType', needs: 'van' };
  if ('to' in order && trip) return { kind: 'onRoad', until: trip.arrivesAt };
  const waits = waitsForStep(truck);
  if ('to' in order && waits) return { kind: 'waits', until: waits.departsAt };
  if ('to' in order && (beside === null ? order.to === cityId && !isSpecial(truck.placeId) : order.to === truck.placeId)) return { kind: 'there' };
  if (beside !== null && beside !== (cityId ?? truck.at?.city)) return { kind: 'away', city: cityId ?? truck.at?.city ?? '' };
  if (!trip && isWithoutDriver(truck)) return { kind: 'noDriver' };
  if ('to' in order) return { kind: 'now' };
  const isNext = trip !== null || waits !== null;
  if (nextLoads(truck).length >= mostNext(truck)) return { kind: 'taken' };
  const { city, at } = endOf(truck);
  const isThere = city === order.freight.from;
  if (!isThere && !canFetchIn(truck, order.freight.from)) return { kind: isNext ? 'elsewhere' : 'away', city: city ?? '' };
  const pull: Pull = order.fetch ? { kind: 'has' } : pullFor(truck, order.freight, trailers);
  if (pull.kind === 'missing') return { kind: 'noTrailer', needs: order.freight.trailer!, stands: pull.stands, hasAny: pull.hasAny, isNext, ...(!isThere && city && { begins: city }) };
  return { ...(isNext ? { kind: 'next', at } : { kind: 'now' }), ...(!isThere && { emptyFrom: city ?? '' }) };
}

const ranks: Fit['kind'][] = ['now', 'next', 'noTrailer', 'away', 'elsewhere', 'onRoad', 'waits', 'taken', 'loaded', 'noDriver', 'there', 'wrongType'];
/** A truck that is where the load waits comes before all that have to drive there empty. */
function rankOf(fit: Fit): number {
  const rank = ranks.indexOf(fit.kind);
  return isReadyFor(fit) ? rank - ranks.length : rank;
}

/** Whether a truck stands, or will stand, exactly where a load waits, so that it does not have to drive there first. */
export const isAtLoad = (t: Truck, order: Order) => 'freight' in order && endOf(t).place === order.freight.fromPlace;

/** The truck that can start soonest. Of several in the same city, it is one that stands at the load. */
export function bestTruck(fleet: Truck[], order: Order, trailers: readonly Trailer[] | null = null): Truck | undefined {
  const rank = (t: Truck) => rankOf(fitOf(t, order, trailers));
  return fleet.toSorted((a, b) => rank(a) - rank(b) || endOf(a).at - endOf(b).at || Number(isAtLoad(b, order)) - Number(isAtLoad(a, order)))[0];
}
