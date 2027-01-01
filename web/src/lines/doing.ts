import type { Address } from '../address';
import { clock, plural } from '../format';
import type { Carrier, Line } from './api';
import { countBy, pilesAt, strandedAt } from './store';
import { doesNow, hasCome } from './phase';
import { isOpenQuestion, kindOf, nameOf, stopName } from './words';

/** What a train, a plane or a boat does, in the few words that a list has for a truck, and the next thing to do with it. */
export interface Doing {
  /** "Ready", or the time when something happens. */
  when: string;
  /** It waits for the player. */
  isBad: boolean;
  state: string;
  cargo: string;
  /** How much of its way is done, from 0 to 1, or null. */
  share: number | null;
  next: { text: string; to: Address; /** The next step of the whole company, and not only something that is possible. */ isMain: boolean } | null;
  /** Needs the player first. The lower, the sooner. */
  rank: number;
}

export function doingOf(line: Line, c: Carrier, now: number): Doing {
  const { trip, stop } = c;
  const { low, stop: place } = kindOf[line.kind];
  const page: Address = { panel: 'trucks', carrier: c.id };
  const loads = trip?.loads.length ? plural(trip.loads.length, 'load') : 'Empty';
  if (trip && isOpenQuestion(trip.emergency)) return { when: 'Needs you', isBad: true, state: `${line.kind === 'plane' ? 'Flies in circles' : 'Stands'} on its way to ${stopName(line, trip.to)}`, cargo: loads, share: null, next: { text: 'Decide what to do', to: page, isMain: true }, rank: 0 };
  const does = trip ? doesNow(line, trip, now) : undefined;
  if (trip && now < trip.departsAt) return { when: clock(trip.departsAt), isBad: false, state: does ?? `Leaves ${stopName(line, trip.from)} at ${clock(trip.departsAt)}`, cargo: loads, share: null, next: null, rank: 4 };
  if (trip) {
    const goal = stopName(line, trip.endsAt ?? trip.to);
    const arrives = trip.emergency?.goesOnAt && trip.emergency.goesOnAt > now ? `Goes on at ${clock(trip.emergency.goesOnAt)} to ${goal}` : null;
    const state = does ?? (hasCome(trip.parts, now) ? `Is unloaded at ${goal}` : trip.hold ? `Waits before ${goal}` : arrives ?? `${line.kind === 'plane' ? 'Flies' : 'On its way'} to ${goal}`);
    return { when: clock(trip.arrivesAt), isBad: false, state, cargo: loads, share: Math.max(0, Math.min(1, (now - trip.departsAt) / Math.max(1, trip.arrivesAt - trip.departsAt))), next: null, rank: 5 };
  }
  const busy = c.busyUntil && c.busyUntil > now ? c.busyUntil : null;
  const isAlternate = stop !== null && stop === line.alternate?.id;
  const piles = isAlternate ? line.stops.flatMap((s) => strandedAt(line, stop, s.id)) : stop ? pilesAt(line, stop) : [];
  const ready = countBy(piles, 0);
  const coming = piles.reduce((sum, p) => sum + p.coming.length, 0);
  const toFetch = line.orders.some((o) => o.state === 'taken' && o.from === stop && o.items.some((l) => l.state === 'atCustomer'));
  const orders: Address = { panel: 'freight', line: line.id };
  const load: Address = { ...page, isLoad: true };
  if (c.debt?.waits && !busy) return { when: 'Needs you', isBad: true, state: `Waits at ${stopName(line, stop)}`, cargo: `${plural(c.debt.missed, 'payment')} are late`, share: null, next: { text: 'Pay what is late', to: page, isMain: true }, rank: 0 };
  const cargo = ready ? `${plural(ready, 'load')} ${ready === 1 ? 'waits' : 'wait'} beside it` : coming ? `${plural(coming, 'load')} ${coming === 1 ? 'is' : 'are'} on the way to it` : `Nothing waits at the ${place}`;
  const next = busy ? null : ready ? { text: line.kind === 'plane' ? 'Plan a flight' : `Load this ${low}`, to: load, isMain: true }
    : toFetch ? { text: 'Bring the loads', to: orders, isMain: true }
    : coming ? null : { text: `Choose from ${plural(line.offers.length, `${low} order`)}`, to: orders, isMain: false };
  return { when: busy ? clock(busy) : 'Ready', isBad: false, state: busy ? `Is unloaded at ${stopName(line, stop)}` : `Stands at ${stopName(line, stop)}`, cargo, share: null, next, rank: busy ? 3 : ready ? 1 : toFetch ? 1 : 2 };
}

/** What its sign on the map says: the same words as in the lists. */
export const signText = (line: Line, carrier: Carrier, now: number): string => `${nameOf(line.kind, carrier)}: ${doingOf(line, carrier, now).state}`;
