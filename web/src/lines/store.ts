import type { CarrierModel, Line, LineLoad, LineOrder } from './api';

/** The loads of one order at the stop where it leaves by train. Those that have a place on another train already are not among them. */
export interface Pile {
  order: LineOrder;
  /** In the store. The ids of the loads. */
  ready: number[];
  /** Still on a truck, and when each one is there. */
  coming: { id: number; at: number }[];
  /** So many still wait at the customer. */
  waiting: number;
}

/** A plane that could not land at its goal has left the load at the other airport. That is neither of the two stores of the line. */
export const isStranded = ({ state, stop }: Pick<LineLoad, 'state' | 'stop'>): boolean => stop != null && (state === 'inStore' || state === 'inFarStore');

const byDue = (a: Pile, b: Pile) => (a.order.dueAt ?? 0) - (b.order.dueAt ?? 0);

/** What has landed at the other airport of a line and still has to go to this goal. */
export function strandedAt({ orders }: Pick<Line, 'orders'>, stop: string, goal: string): Pile[] {
  return orders.filter((o) => o.state === 'taken' && o.to === goal)
    .map((order) => ({ order, ready: order.items.filter((l) => isStranded(l) && l.stop === stop).map((l) => l.id), coming: [], waiting: 0 }))
    .filter((p) => p.ready.length > 0)
    .sort(byDue);
}

/** What stands in the store of a stop or is on its way there, first the order that has to arrive first. */
export function pilesAt({ orders }: Pick<Line, 'orders'>, stop: string): Pile[] {
  return orders.filter((o) => o.state === 'taken' && o.from === stop)
    .map((order) => ({
      order,
      ready: order.items.filter((l) => l.state === 'inStore' && !isStranded(l)).map((l) => l.id),
      coming: order.items.flatMap((l) => (l.state === 'toStop' && l.carrier === null && l.arrivesAt !== null ? [{ id: l.id, at: l.arrivesAt }] : [])).sort((a, b) => a.at - b.at),
      waiting: order.items.filter((l) => l.state === 'atCustomer').length,
    }))
    .filter((p) => p.ready.length + p.coming.length + p.waiting > 0)
    .sort(byDue);
}

/** The loads that are there before a train closes: first those in the store, then those whose truck comes in time. */
export const loadsBy = (p: Pile, closesAt: number): number[] => [...p.ready, ...p.coming.filter((c) => c.at <= closesAt).map((c) => c.id)];
export const countBy = (piles: readonly Pile[], closesAt: number): number => piles.reduce((sum, p) => sum + loadsBy(p, closesAt).length, 0);

/**
 * The offers of a stop in the order in which the player has seen them: new ones come at the end, and what the company has
 * just taken stays in its place. It is the same list again if nothing has changed.
 */
export function rowsOf(old: readonly LineOrder[], { offers, orders }: Pick<Line, 'offers' | 'orders'>, stop: string): readonly LineOrder[] {
  const open = new Map(offers.filter((o) => o.from === stop).map((o) => [o.id, o]));
  const mine = new Set(orders.map((o) => o.id));
  const kept = old.flatMap((o) => open.get(o.id) ?? (mine.has(o.id) ? o : []));
  const seen = new Set(old.map((o) => o.id));
  const rows = [...kept, ...[...open.values()].filter((o) => !seen.has(o.id))];
  return rows.length === old.length && rows.every((o, i) => o === old[i]) ? old : rows;
}

/** How many loads of each order go along. */
export type Choice = ReadonlyMap<number, number>;

/** How many loads of this order go along, of those that are there in time. */
export const countOf = (p: Pile, choice: Choice, closesAt: number): number => Math.min(loadsBy(p, closesAt).length, choice.get(p.order.id) ?? 0);

/** The loads that go along, in the order of the wagons. */
export const chosenLoads = (piles: readonly Pile[], choice: Choice, closesAt: number): number[] => piles.flatMap((p) => loadsBy(p, closesAt).slice(0, choice.get(p.order.id) ?? 0));

/** As many loads as the train takes, the most urgent orders first. */
export function fill(piles: readonly Pile[], { maxLoads, maxTonnes, emptyTonnes }: Pick<CarrierModel, 'maxLoads' | 'maxTonnes' | 'emptyTonnes'>, closesAt: number): Choice {
  let [free, tonnes] = [maxLoads, maxTonnes];
  return new Map(piles.map((p) => {
    const each = p.order.tonnes + emptyTonnes;
    const n = Math.min(free, loadsBy(p, closesAt).length, Math.floor(tonnes / each));
    free -= n;
    tonnes -= n * each;
    return [p.order.id, n];
  }));
}
