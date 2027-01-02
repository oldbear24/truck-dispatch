import { useEffect, useSyncExternalStore } from 'react';
import { here } from '../phone/away';
import { getHome, type OwnHome } from './api';

/** After a failure the page tries again, in milliseconds. */
const again = 15_000;
/** The server needs a moment after the time of a bill. */
const afterBill = 3000;
/** A timer cannot wait much longer than some weeks, and a page in the background forgets it anyway. */
const longestWait = 3_600_000;

// The tab, the cards and the map show the same flat, so they ask together.
/** Undefined until somebody has asked, and null with an older server. */
let known: OwnHome | null | undefined;
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const show = (home: OwnHome | null | undefined) => { known = home; for (const tell of listeners) tell(); };
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const seen = () => known;

/** Asks now, for example after the player has done something. */
export async function reloadHome(): Promise<void> {
  if (known === null) return;
  clearTimeout(timer);
  const mine = ++asked;
  const now = await getHome().catch(() => undefined);
  if (mine !== asked) return; // a later question knows more
  if (now === undefined) timer = setTimeout(reloadHome, again);
  else show(now);
}

/** Another player on this device must not see it. */
export function forgetHome(): void {
  asked++;
  clearTimeout(timer);
  show(undefined);
}

/** A wage that lies ready is paid when somebody looks in, so the page says that somebody does, and asks again. */
export const fetchWage = (): Promise<void> => here().then(() => {}, () => {}).then(reloadHome);

/** How long the page waits until there is a wage to fetch. Null when none will come. */
export const wageIn = (wage: Pick<OwnHome['wage'], 'nextAt' | 'ready'>, now: number): number | null =>
  (wage.ready > 0 ? 0 : wage.nextAt === null ? null : Math.min(longestWait, Math.max(0, wage.nextAt - now) + afterBill));

/** The own flat. Undefined until it is loaded, and null where the server has none. `isOpen` while the player looks at it. */
export function useHome(isWanted: boolean, isOpen: boolean): OwnHome | null | undefined {
  const home = useSyncExternalStore(listen, seen, seen);
  useEffect(() => { if (isWanted && known === undefined) void reloadHome(); }, [isWanted]);
  useEffect(() => { if (isOpen && known) void reloadHome(); }, [isOpen]);
  useEffect(() => {
    const wait = isOpen && home ? wageIn(home.wage, Date.now()) : null;
    if (wait === null) return;
    // What does not fit is not paid, but it does not lie there any more either, so this ends. Should it not, the page does not ask all the time.
    const next = setTimeout(fetchWage, wait || 200);
    return () => clearTimeout(next);
  }, [isOpen, home?.wage.ready, home?.wage.nextAt]);
  return home;
}
