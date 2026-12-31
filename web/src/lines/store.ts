import type { Line, LineOrder } from './api';

/** The loads of one order at the stop where it leaves by train. */
export interface Pile {
  order: LineOrder;
  /** In the store. The ids of the loads. */
  ready: number[];
  /** When the trucks bring the others. */
  coming: number[];
  /** So many still wait at the customer. */
  waiting: number;
}

/** What stands in the store of a stop or is on its way there, first the order that has to arrive first. */
export function pilesAt({ orders }: Pick<Line, 'orders'>, stop: string): Pile[] {
  return orders.filter((o) => o.state === 'taken' && o.from === stop)
    .map((order) => ({
      order,
      ready: order.items.filter((l) => l.state === 'inStore').map((l) => l.id),
      coming: order.items.flatMap((l) => (l.state === 'toStop' && l.arrivesAt !== null ? [l.arrivesAt] : [])).sort((a, b) => a - b),
      waiting: order.items.filter((l) => l.state === 'atCustomer').length,
    }))
    .filter((p) => p.ready.length + p.coming.length + p.waiting > 0)
    .sort((a, b) => (a.order.dueAt ?? 0) - (b.order.dueAt ?? 0));
}

/** So many loads are in the store at this time, if nothing else is hired and nothing leaves. */
export const readyBy = (piles: readonly Pile[], at: number): number =>
  piles.reduce((sum, p) => sum + p.ready.length + p.coming.filter((t) => t <= at).length, 0);

/** How many loads of each order go along. */
export type Choice = ReadonlyMap<number, number>;

/** The loads that go along, in the order of the wagons. What has left the store since then is not among them. */
export const chosenLoads = (piles: readonly Pile[], choice: Choice): number[] => piles.flatMap((p) => p.ready.slice(0, choice.get(p.order.id) ?? 0));

/** As many loads as there are wagons, the most urgent orders first. Whether they are too heavy, only the server knows. */
export function fill(piles: readonly Pile[], wagons: number): Choice {
  let free = wagons;
  return new Map(piles.map((p) => { const n = Math.min(free, p.ready.length); free -= n; return [p.order.id, n]; }));
}
