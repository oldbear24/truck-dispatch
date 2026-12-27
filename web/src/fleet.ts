import type { Freight, Order, Truck } from './api';

/** Where a truck stands, or where its trip ends. */
export const placeOf = (t: Truck): string | null => t.cityId ?? t.trip?.to ?? null;

const readyAt = (t: Truck) => t.trip?.arrivesAt ?? 0;

/** A city shows its freight only while a truck of the player is there or on its way. Soonest first. */
export function visibleCities(fleet: Truck[]): Set<string> {
  return new Set(fleet.toSorted((a, b) => readyAt(a) - readyAt(b)).flatMap((t) => placeOf(t) ?? []));
}

/** What the map shows. The player can hide other companies, but never the own trucks. */
export const trucksOnMap = (trucks: Truck[], companyId: number, withRivals: boolean) =>
  withRivals ? trucks : trucks.filter((t) => t.companyId === companyId);

/** Parked trucks stand in a row above their city. This is the place of each one in it, the own trucks first. */
export function rowsOf(trucks: Truck[], companyId: number): Map<number, number> {
  const waiting = new Map<string, number>();
  const places = new Map<number, number>();
  for (const { id, cityId } of trucks.toSorted((a, b) => Number(b.companyId === companyId) - Number(a.companyId === companyId))) {
    if (cityId === null) continue;
    const n = waiting.get(cityId) ?? 0;
    waiting.set(cityId, n + 1);
    places.set(id, n);
  }
  return places;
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
  | { kind: 'there' };

export const canTake = (fit: Fit) => fit.kind === 'now' || fit.kind === 'next';

export function fitOf({ cityId, trip, next }: Truck, order: Order): Fit {
  if (!trip) {
    const start = 'freight' in order ? order.freight.from : cityId;
    if ('to' in order && order.to === cityId) return { kind: 'there' };
    return start === cityId ? { kind: 'now' } : { kind: 'away', city: cityId! };
  }
  if ('to' in order) return { kind: 'onRoad', until: trip.arrivesAt };
  if (next) return { kind: 'taken', to: next.to };
  return trip.to === order.freight.from ? { kind: 'next', at: trip.arrivesAt } : { kind: 'elsewhere', city: trip.to };
}

const ranks: Fit['kind'][] = ['now', 'next', 'away', 'elsewhere', 'onRoad', 'taken', 'there'];

/** The truck that can start soonest. */
export function bestTruck(fleet: Truck[], order: Order): Truck | undefined {
  const rank = (t: Truck) => ranks.indexOf(fitOf(t, order).kind);
  return fleet.toSorted((a, b) => rank(a) - rank(b) || readyAt(a) - readyAt(b))[0];
}
