import { clock, money } from '../format';
import type { Line, LineOrder } from './api';
import { goodsOf } from './words';

// An order can go in two trips: the rest of its loads waits at the stop for free, and the customer pays when the last one is there. For a boat,
// the weight ends nearly always before the places do, so without this, a part of it stays empty.

/** What still fits, by places and by weight. */
export interface Free { loads: number; tonnes: number }
/** So many loads of this weight fit. What ends first counts. */
export const fitIn = ({ loads, tonnes }: Free, each: number): number => Math.max(0, Math.min(loads, Math.floor(tonnes / each + 1e-9)));

export interface Split { order: LineOrder; now: number; rest: number; /** The next trip has no room for all of the rest, beside what other orders leave for it. */ isTooMuch?: boolean }
/** Which of these rests fit into the next trip, one after the other. */
export function nextHasRoom(rests: readonly { tonnes: number; rest: number }[], empty: Free): boolean[] {
  let { loads, tonnes } = empty;
  return rests.map(({ tonnes: each, rest }) => {
    const n = Math.min(rest, fitIn({ loads, tonnes }, each));
    [loads, tonnes] = [loads - n, tonnes - n * each];
    return n === rest;
  });
}
/** What goes with this trip of each order, one after the other, and what has to wait. */
/** @param empty What the carrier takes when nothing waits for it, for the next trip. */
export function splitOf(orders: readonly LineOrder[], free: Free, empty?: Free): { parts: Split[]; free: Free } {
  let { loads, tonnes } = free;
  const parts = orders.map((order): Split => {
    const now = Math.min(order.loads, fitIn({ loads, tonnes }, order.tonnes));
    [loads, tonnes] = [loads - now, tonnes - now * order.tonnes];
    return { order, now, rest: order.loads - now };
  });
  if (empty) nextHasRoom(parts.map((p) => ({ tonnes: p.order.tonnes, rest: p.rest })), empty).forEach((fits, i) => { if (!fits) parts[i]!.isTooMuch = true; });
  return { parts, free: { loads: Math.max(0, loads), tonnes: Math.max(0, tonnes) } };
}

/** Whether the rest is still in time with the next trip. Undefined where the server does not say how long that takes. */
export type InTime = boolean | undefined;
/** @param unloadedAt When the first part is at the other end. */
export function isRestInTime(order: Pick<LineOrder, 'from' | 'hire'>, trips: Line['trips'], unloadedAt: number | undefined, dueAt: number | null, isAtAnchor = false): InTime {
  const trip = trips?.[order.from];
  const again = (isAtAnchor ? trip?.againAtAnchorMs : undefined) ?? trip?.againMs;
  if (again === undefined || unloadedAt === undefined || dueAt === null) return undefined;
  return unloadedAt + again + order.hire.last.lasts <= dueAt;
}
/** The same for an order that nobody has taken yet, if its trucks leave at once. */
export function isOfferInTime(order: LineOrder, trips: Line['trips'], now: number): InTime {
  const first = trips?.[order.from]?.firstMs;
  return isRestInTime(order, trips, first === undefined ? undefined : now + order.hire.first.lasts + first, now + order.dueMs);
}

/** What becomes of the loads that stay behind. A train and a plane have too little time for a second trip nearly always, so nobody recommends one there. */
export function restText(kind: Line['kind'], rest: number, inTime: InTime, dueAt: number | null, isTooMuch = false): { text: string; isBad: boolean } {
  const other = rest === 1 ? 'The other one' : `The other ${rest}`;
  if (isTooMuch) return { isBad: true, text: `${other} ${rest === 1 ? 'needs' : 'need'} more than two trips.` };
  if (inTime === false) return { isBad: true, text: `${other} would be too late with the next trip.` };
  if (kind === 'boat' || kind === 'ship') return { isBad: false, text: `${other} can go with the next trip${inTime && dueAt !== null ? `, in time until ${clock(dueAt)}` : ''}.` };
  return inTime ? { isBad: false, text: `${other} ${rest === 1 ? 'needs' : 'need'} a second trip.` } : { isBad: true, text: `${other} ${rest === 1 ? 'needs' : 'need'} a second trip, and that is mostly too late.` };
}
/** Before one takes an order of which not everything fits. */
export function splitText(kind: Line['kind'], { order, now: fits, rest, isTooMuch }: Split, inTime: InTime, now: number): { text: string; isBad: boolean } {
  const after = restText(kind, rest, inTime, now + order.dueMs, isTooMuch);
  if (!fits) return { ...after, text: `None of these ${order.loads} loads fits now.${after.text.replace(/^The other (one|\d+)/, rest === 1 ? ' It' : ' They').replace(/^( They) needs /, '$1 need ')}` };
  return { ...after, text: `${fits} of ${order.loads} loads ${fits === 1 ? 'fits' : 'fit'} now. ${after.text}` };
}

/** One more order for a boat that is not full, if its rest is surely in time. The one that pays best for each tonne, because a boat is full by its weight. */
export function oneMore(others: readonly LineOrder[], free: Free, trips: Line['trips'], now: number): LineOrder | undefined {
  return [...others].sort((a, b) => b.pay / (b.loads * b.tonnes) - a.pay / (a.loads * a.tonnes)).find((o) => { const n = fitIn(free, o.tonnes); return n > 0 && n < o.loads && isOfferInTime(o, trips, now) === true; });
}
export const oneMoreText = (order: LineOrder, { tonnes }: Free): string => `There is room for ${Math.floor(tonnes).toLocaleString('en-GB')} t more. One more order can go in two trips: ${goodsOf(order)}, for ${money(order.pay)}.`;
