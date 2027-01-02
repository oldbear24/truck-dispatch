import { useSyncExternalStore } from 'react';
import { knowCarriers } from '../address';
import { getLines, type Lines } from './api';
import { sortLines } from './lineId';

/** After a failure the page tries again, in milliseconds. */
const again = 15_000;

// The map, the bar and the panel show the same lines, so they ask together.
let known: Lines | null = null;
/** The number of the live connection. Null where the server has no lines, and then nobody ever asks. */
let news: number | null = null;
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const seen = () => known;
const show = (lines: Lines | null) => { known = lines; knowCarriers(new Map(lines?.lines.flatMap((l) => l.carriers.map((c) => [c.id, l.id] as const)))); for (const tell of listeners) tell(); };

/** Calls with the lines whenever they are asked for again, and with null when the player leaves. */
export const onLines = (tell: (lines: Lines | null) => void) => { listeners.add(() => tell(known)); };

/** Asks now, for example after the player has done something. */
export async function reloadLines(): Promise<void> {
  if (news === null) return;
  clearTimeout(timer);
  const mine = ++asked;
  const now = await getLines().catch(() => undefined);
  if (mine !== asked) return; // a later question knows more
  if (now === undefined) timer = setTimeout(reloadLines, again);
  else show(now && { ...now, lines: sortLines(now.lines) });
}

/** The live connection says with another number that something about the lines is new. */
export function linesChanged(number: number | null): void {
  if (number === news) return;
  news = number;
  if (number === null) forgetLines();
  else void reloadLines();
}

/** False where the server has no lines, and until the live connection has said that it has some. */
export const areLinesComing = (): boolean => news !== null && known === null;

/** Another player on this device must not see them. */
export function forgetLines(): void {
  asked++;
  news = null;
  clearTimeout(timer);
  show(null);
}

/** The own trains. Null where the server has no lines. */
export const useLines = (): Lines | null => useSyncExternalStore(listen, seen, seen);
