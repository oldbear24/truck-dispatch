import { clock } from '../format';
import type { LineQuote } from './api';
import type { Traffic } from './traffic';

// How much is going on at the stops of a line. Everything here comes from the server.

export type BusyHour = Traffic['busy'][number];

export const hoursAt = (busy: readonly BusyHour[], where: string): BusyHour[] => busy.filter((h) => h.where === where).toSorted((a, b) => a.startsAt - b.startsAt);

/** Whether a time lies in this hour. All of them are equally long. */
export function isIn(hours: readonly BusyHour[], i: number, at: number): boolean {
  const long = hours.length > 1 ? hours[1]!.startsAt - hours[0]!.startsAt : Infinity;
  return hours[i]!.startsAt <= at && at < hours[i]!.startsAt + long;
}

/** The best and the worst hour, in words. Small differences are not worth a thought. */
export function busyText(hours: readonly BusyHour[]): string {
  const most = hours.reduce((a, b) => (b.share > a.share ? b : a));
  const least = hours.reduce((a, b) => (b.share < a.share ? b : a));
  if (most.share < 0.15) return 'It is quiet all the time.';
  if (most.share - least.share < 0.1) return 'It is the same all the time.';
  return `Busiest from ${clock(most.startsAt)}, quietest from ${clock(least.startsAt)}.`;
}

/** Only a server that knows the traffic of others says when the next place is free, or null if this departure has one. */
export const hasTraffic = (quote: Pick<LineQuote, 'nextAt'> | null): boolean => quote?.nextAt !== undefined;
/** What the player has seen goes along with the plan. An older server does not know that field, and would refuse it. */
export const seen = (quote: Pick<LineQuote, 'nextAt' | 'arrivesAt'>): { arrivesAt?: number } => (hasTraffic(quote) ? { arrivesAt: quote.arrivesAt } : {});

/** When it really leaves: after everything that it waits for at the start, such as the queue for the runway. */
export function leavesAt({ departsAt, way }: Pick<LineQuote, 'departsAt' | 'way'>): number {
  let at = departsAt;
  for (const s of way?.stays ?? []) if (s.startsAt !== undefined && s.startsAt <= at + 1000) at = Math.max(at, s.startsAt + s.lasts);
  return at;
}
