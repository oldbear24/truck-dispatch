import { useMemo, useSyncExternalStore } from 'react';
import { type Address, above, formatAddress, isStep, parseAddress } from './address';

const listeners = new Set<() => void>();
const here = () => location.pathname + location.search;

/** Each step remembers which address it was opened from. */
interface Step { before: string | null }
const before = () => (history.state as Step | null)?.before ?? null;

function move(how: 'pushState' | 'replaceState', to: Address, from: string | null) {
  history[how]({ before: from } satisfies Step, '', formatAddress(to));
  listeners.forEach((l) => l());
}

export function go(to: Address): void {
  if (formatAddress(to) === here()) return;
  // The messages were opened above this address, so closing them is a step back.
  if (currentAddress().isMessages && before() === formatAddress(to)) return history.back();
  if (isStep(parseAddress(here()), to)) move('pushState', to, here());
  else move('replaceState', to, before());
}

/** Goes back from the details. The page does not grow a history of lists that were left. */
export function leave(to: Address = above(parseAddress(here()))): void {
  if (before() === formatAddress(to)) history.back();
  else move('replaceState', to, before());
}

export const currentAddress = () => parseAddress(here());

/** An address from before trains, planes and boats stood beside the trucks gets its new words, without a step. */
export function renewAddress(): void {
  if (location.pathname.startsWith('/lines')) history.replaceState(history.state, '', formatAddress(currentAddress()));
}

export function useAddress(): Address {
  const text = useSyncExternalStore((onChange) => {
    listeners.add(onChange);
    addEventListener('popstate', onChange);
    return () => {
      listeners.delete(onChange);
      removeEventListener('popstate', onChange);
    };
  }, here, () => '/'); // tests draw without a browser
  return useMemo(() => parseAddress(text), [text]);
}
