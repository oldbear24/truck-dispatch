import type { City, Freight, Order, Truck, VehicleType } from './api';
import { flat } from './drawing';
import { isWithoutDriver } from './people/crew';

/** The city where a truck stands, or where its trip ends. */
export const cityOf = (t: Truck): string | null => t.cityId ?? t.trip?.to ?? null;

/** The place in that city. It is not known for the end of a trip from before cities had places. */
export const placeOf = (t: Truck): string | null => t.placeId ?? t.trip?.legs.at(-1)?.toPlace ?? null;

const readyAt = (t: Truck) => t.trip?.arrivesAt ?? 0;

/** A city shows its freight only while a truck of the player is there or on its way. Soonest first. */
export function visibleCities(fleet: Truck[]): Set<string> {
  return new Set(fleet.toSorted((a, b) => readyAt(a) - readyAt(b)).flatMap((t) => cityOf(t) ?? []));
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

/** Changes with every departure and every arrival, also when the visible cities stay the same. */
export const whereabouts = (fleet: Truck[]) => fleet.map((t) => `${t.id}:${t.trip?.id ?? t.cityId}`).join();

/**
 * The open offers of the given cities. A city without offers has an empty
 * list, and a city that is missing is one that nobody asked about.
 */
export function offersByCity(offers: Freight[], cities: Iterable<string>, now: number): Map<string, Freight[]> {
  const found = new Map([...cities].map((c): [string, Freight[]] => [c, []]));
  for (const f of offers) if (f.expiresAt > now) found.get(f.from)?.push(f);
  return found;
}

/** The loads that a vehicle of the player can take where it stands or arrives. The others in sight are for the wrong type. */
export function usableOffers(byCity: ReadonlyMap<string, Freight[]>, fleet: Truck[]): Map<string, Freight[]> {
  return new Map([...byCity].map(([city, offers]) => [city, offers.filter((f) => fleet.some((t) => t.type === f.vehicle && cityOf(t) === city))]));
}

/** Where a parked truck can drive without a load, with the one that has the shortest way. The nearest city comes first, as the crow flies. */
export function emptyGoals(cities: City[], fleet: Truck[]): { city: City; truck: Truck }[] {
  const spots = new Map(cities.map((c) => [c.id, flat([c.lon, c.lat])]));
  return cities.flatMap((city) => {
    const goal = spots.get(city.id)!;
    const ways = fleet.flatMap((truck) => {
      const at = truck.cityId !== city.id && spots.get(truck.cityId ?? '');
      return at ? [{ city, truck, far: Math.hypot(at.x - goal.x, at.y - goal.y) }] : [];
    });
    return ways.sort((a, b) => a.far - b.far).slice(0, 1);
  }).sort((a, b) => a.far - b.far);
}

/** How a truck could carry out an order. */
export type Fit =
  | { kind: 'now' }
  /** The truck will arrive where the load waits, and can take it then. */
  | { kind: 'next'; at: number }
  /** It stands in another city and would have to drive there without pay. */
  | { kind: 'away'; city: string }
  | { kind: 'elsewhere'; city: string }
  | { kind: 'taken'; to: string }
  /** Empty trips cannot be booked ahead. */
  | { kind: 'onRoad'; until: number }
  | { kind: 'there' }
  /** It stands where the load is, but nobody sits in it. */
  | { kind: 'noDriver' }
  /** The load is for another type of vehicle. */
  | { kind: 'wrongType'; needs: VehicleType };

export const canTake = (fit: Fit) => fit.kind === 'now' || fit.kind === 'next';

export function fitOf(truck: Truck, order: Order): Fit {
  const { type, cityId, trip, next } = truck;
  if ('freight' in order && order.freight.vehicle !== type) return { kind: 'wrongType', needs: order.freight.vehicle };
  if (!trip) {
    const start = 'freight' in order ? order.freight.from : cityId;
    if ('to' in order && order.to === cityId) return { kind: 'there' };
    if (isWithoutDriver(truck)) return { kind: 'noDriver' };
    return start === cityId ? { kind: 'now' } : { kind: 'away', city: cityId! };
  }
  if ('to' in order) return { kind: 'onRoad', until: trip.arrivesAt };
  if (next) return { kind: 'taken', to: next.to };
  return trip.to === order.freight.from ? { kind: 'next', at: trip.arrivesAt } : { kind: 'elsewhere', city: trip.to };
}

const ranks: Fit['kind'][] = ['now', 'next', 'away', 'elsewhere', 'onRoad', 'taken', 'noDriver', 'there', 'wrongType'];

/** Whether a truck stands, or will stand, exactly where a load waits, so that it does not have to drive there first. */
export const isAtLoad = (t: Truck, order: Order) => 'freight' in order && placeOf(t) === order.freight.fromPlace;

/** The truck that can start soonest. Of several in the same city, it is one that stands at the load. */
export function bestTruck(fleet: Truck[], order: Order): Truck | undefined {
  const rank = (t: Truck) => ranks.indexOf(fitOf(t, order).kind);
  return fleet.toSorted((a, b) => rank(a) - rank(b) || readyAt(a) - readyAt(b) || Number(isAtLoad(b, order)) - Number(isAtLoad(a, order)))[0];
}
