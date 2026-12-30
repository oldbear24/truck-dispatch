import { useState } from 'react';
import { type Back, Outdated } from '../api';

/** What comes back at this moment. The server has worked it out. */
export const backNow = (back: Back | null | undefined, now: number): number => entryNow(back, now)?.amount ?? 0;

const entryNow = (back: Back | null | undefined, now: number) => back?.find((b) => b.until === null || b.until >= now);

/** What the player gets for stopping some work, and what less it is later. */
export function stopText(back: Back, now: number, money: (cents: number) => string, clock: (at: number) => string): string {
  const entry = entryNow(back, now);
  if (!entry || entry.until === null) return `If you stop now, you get ${money(entry?.amount ?? 0)} back.`;
  const later = back[back.indexOf(entry) + 1];
  return `If you stop until ${clock(entry.until)}, you get ${money(entry.amount)} back.${later ? ` After that, it is ${money(later.amount)}.` : ''}`;
}

export interface Seen { about: string; amount: number }

/** Null while the amount is the one that the player has seen, and otherwise the old one. */
export const oldAmount = (seen: Seen, about: string, amount: number): number | null => (seen.about === about && seen.amount !== amount ? seen.amount : null);

/**
 * An amount can become another one while the player looks at it: an admin changes a price, or some time is over. Then the
 * page says so, and nobody pays or loses the new one with a tap that was meant for the old one.
 * @param about What it is for. Something else is a new question, and its amount is no surprise.
 */
export function useSeenAmount(about: string, amount: number): { old: number | null; accept: () => void } {
  const [seen, setSeen] = useState<Seen>({ about, amount });
  if (seen.about !== about) setSeen({ about, amount });
  return { old: oldAmount(seen, about, amount), accept: () => setSeen({ about, amount }) };
}

/** Loads the prices again when the server has another one. */
export async function orReload<T>(answer: Promise<T>, reload: () => void): Promise<T> {
  try {
    return await answer;
  } catch (e) {
    if (e instanceof Outdated) reload();
    throw e;
  }
}
