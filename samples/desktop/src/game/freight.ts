import { money } from './format';
import type { Cost, Freight, Quote } from './types';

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

/** What a player should know before sending the truck. */
export function warnings(quote: Quote): string[] {
  const list: string[] = [];
  if (quote.penalty > 0) list.push(`This delivery will be late, so the customer pays ${money(quote.penalty)} less.`);
  if (quote.profit < 0) list.push(`You lose ${money(-quote.profit)} on this trip.`);
  return list;
}
