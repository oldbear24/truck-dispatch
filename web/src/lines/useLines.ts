import { useEffect, useSyncExternalStore } from 'react';
import { getLines, type Lines } from './api';

/** So often the page asks again while something shows them, in milliseconds. The live connection will tell it later. */
const again = 15_000;

// The map, the bar and the panel show the same lines, so they ask together.
let known: Lines | null = null;
/** The server has said that there are none, so nobody asks again before the next player signs in. */
let isOff = false;
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const watching = new Set<symbol>();
const listeners = new Set<() => void>();
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const seen = () => known;
const show = (lines: Lines | null) => { known = lines; for (const tell of listeners) tell(); };

/** Asks now, for example after the player has done something. */
export async function reloadLines(): Promise<void> {
  if (isOff) return;
  clearTimeout(timer);
  const mine = ++asked;
  const now = await getLines().catch(() => undefined);
  if (mine !== asked) return; // a later question knows more
  if (now === null) isOff = true;
  if (now !== undefined) show(now);
  if (!isOff && watching.size > 0) timer = setTimeout(reloadLines, again);
}

/** Another player on this device must not see them. */
export function forgetLines(): void {
  asked++;
  isOff = false;
  clearTimeout(timer);
  show(null);
}

/** The own trains. Null where the server has no lines, and then it is asked only once. */
export function useLines(isShown: boolean): Lines | null {
  const lines = useSyncExternalStore(listen, seen, seen);
  useEffect(() => {
    if (!isShown) return;
    const me = Symbol('lines');
    watching.add(me);
    if (watching.size === 1) void reloadLines();
    return () => {
      watching.delete(me);
      if (watching.size === 0) clearTimeout(timer);
    };
  }, [isShown]);
  return lines;
}
