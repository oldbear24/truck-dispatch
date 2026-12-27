import type { Cost, Freight, Quote } from './api';
import { money } from './format';

export const costName: Record<Cost, string> = { fuel: 'Fuel', tolls: 'Tolls', wages: 'Wages', upkeep: 'Maintenance' };

/** "car_parts" becomes "Car parts". */
export function cargoName(id: string): string {
  const words = id.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Pay per kilometre in cents. */
export const payPerKm = (f: Freight) => f.reward / (f.meters / 1000);

export type Sorting = 'perKm' | 'pay' | 'distance' | 'destination';

/** Best offers first. Equal ones are ordered by what they pay per kilometre. */
export function sortFreight(offers: Freight[], by: Sorting, cityName: (id: string) => string): Freight[] {
  const compare: Record<Sorting, (a: Freight, b: Freight) => number> = {
    perKm: () => 0,
    pay: (a, b) => b.reward - a.reward,
    distance: (a, b) => a.meters - b.meters,
    destination: (a, b) => cityName(a.to).localeCompare(cityName(b.to)),
  };
  return offers.toSorted((a, b) => compare[by](a, b) || payPerKm(b) - payPerKm(a) || a.id - b.id);
}

export interface Waiting {
  count: number;
  /** The best pay per kilometre, in cents. */
  best: number;
}

/** What waits in each city. Cities without an offer are missing. */
export function waitingByCity(offers: Freight[]): Map<string, Waiting> {
  const cities = new Map<string, Waiting>();
  for (const f of offers) {
    const old = cities.get(f.from);
    cities.set(f.from, { count: (old?.count ?? 0) + 1, best: Math.max(old?.best ?? 0, payPerKm(f)) });
  }
  return cities;
}

/** What a player should know before sending the truck. */
export function warnings(quote: Quote, isEmpty: boolean): string[] {
  if (isEmpty) return ['Nobody pays for an empty trip.'];
  const list: string[] = [];
  if (quote.penalty > 0) list.push(`This delivery will be late, so the customer pays ${money(quote.penalty)} less.`);
  if (quote.profit < 0) list.push(`You lose ${money(-quote.profit)} on this trip.`);
  return list;
}
