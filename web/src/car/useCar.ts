import { useSyncExternalStore } from 'react';
import { getCar, type OwnerCar } from './api';

/** After a failure the page tries again, in milliseconds. */
const again = 15_000;
// The list, the map and the notebook show the same car, so they ask together.
let known: OwnerCar | null = null;
/** The number of the live connection. */
let news: number | undefined;
let isOpen = false;
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const show = (car: OwnerCar | null) => { known = car; for (const tell of listeners) tell(); };
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const seen = () => known;

/** Asks now, for example after the player has done something. */
export async function reloadCar(): Promise<void> {
  if (!isOpen) return;
  clearTimeout(timer);
  const mine = ++asked;
  const now = await getCar().catch(() => undefined);
  if (mine !== asked) return; // a later question knows more
  if (now === undefined) timer = setTimeout(reloadCar, again);
  else show(now);
}

/** With the first news of the live connection, and then with each new number. Without a car there is no number, and the page asks once. */
export function carChanged(number: number | undefined): void {
  if (isOpen && number === news) return;
  isOpen = true;
  news = number;
  void reloadCar();
}

/** Another player on this device must not see it. */
export function forgetCar(): void {
  asked++;
  isOpen = false;
  news = undefined;
  clearTimeout(timer);
  show(null);
}

/** The small car of the owner, or the offers of the dealer. Null where the server has none, and until it is loaded. */
export const useCar = (): OwnerCar | null => useSyncExternalStore(listen, seen, seen);
