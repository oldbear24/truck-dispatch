import type { Cost, Costs, Freight, Quote, TripReport } from './api';
import { ferryOf } from './ferry/ferries';
import { ferryWarnings } from './ferry/words';
import { money, weight } from './format';

export const costName: Record<Cost, string> = { fuel: 'Fuel', tolls: 'Tolls', ferry: 'Ferry', wages: 'Wages', upkeep: 'Maintenance', fines: 'Fine', service: 'Service truck', dispatcher: 'Dispatcher' };

/** Most trips do not have them, and nobody has to read that the dispatcher cost nothing. */
const rare: Cost[] = ['ferry', 'fines', 'service', 'dispatcher'];

/** The costs one by one, for reading. After a fine, another truck had to help, and maybe a service truck, too. */
export const costLines = (costs: Partial<Costs>) =>
  (Object.keys(costName) as Cost[]).filter((c) => !rare.includes(c) || costs[c]).map((c) => ({ name: c === 'service' && costs.fines ? 'Help on the road' : costName[c], cents: costs[c] ?? 0 }));

/** "car_parts" becomes "Car parts". */
export function cargoName(id: string): string {
  const words = id.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Bread, 350 kg" */
export const goodsText = (cargo: string, tonnes: number) => `${cargoName(cargo)}, ${weight(tonnes)}`;

/** Pay per kilometre in cents. The customer pays for the way over the sea, too, or such a load would look ten times as good as it is. */
export const payPerKm = (f: Freight) => f.reward / ((f.meters + (ferryOf(f.ferry ?? undefined)?.meters ?? 0)) / 1000);

export type Sorting = 'perKm' | 'pay' | 'distance' | 'destination';

/** Best offers first. Equal ones are ordered by what they pay per kilometre. */
export function sortFreight(offers: Freight[], by: Sorting, goalOf: (f: Freight) => string): Freight[] {
  const compare: Record<Sorting, (a: Freight, b: Freight) => number> = {
    perKm: () => 0,
    pay: (a, b) => b.reward - a.reward,
    distance: (a, b) => a.meters - b.meters,
    destination: (a, b) => goalOf(a).localeCompare(goalOf(b)),
  };
  return offers.toSorted((a, b) => compare[by](a, b) || payPerKm(b) - payPerKm(a) || a.id - b.id);
}

/** What a player should know before sending the truck. */
export function warnings(quote: Quote, isEmpty: boolean): string[] {
  if (isEmpty) return ['Nobody pays for an empty trip.'];
  const list = ferryWarnings(quote);
  if (quote.penalty > 0) list.push(`This delivery will be late, so the customer pays ${money(quote.penalty)} less.`);
  if (quote.profit < 0) list.push(`You lose ${money(-quote.profit)} on this trip.`);
  return list;
}

/** Why a trip lost money, or null if it did not. */
export function whyLoss({ profit, penalty, reward, costs }: Pick<TripReport, 'profit' | 'penalty' | 'reward'> & { costs?: Partial<Costs> }): string | null {
  if (profit >= 0) return null;
  if (reward === null) return 'Nobody pays for an empty trip, so everything it cost is a loss.';
  const check = costs?.fines ? costs.fines + (costs.service ?? 0) : 0;
  if (check > 0 && profit + check + penalty >= 0) return `The truck was too heavy, and that made the loss. Without the fine and the help, this trip would have earned ${money(profit + check)}.`;
  if (penalty === 0) return 'The customer paid less than the trip cost.';
  const onTime = profit + penalty;
  return onTime < 0
    ? 'The customer paid less than the trip cost, and the late penalty made it worse.'
    : `The late penalty made the loss. On time, this trip would have earned ${money(onTime)}.`;
}
