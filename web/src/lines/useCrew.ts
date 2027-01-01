import { useSyncExternalStore } from 'react';
import { type Crew, getCrew } from './crewApi';
import { onLines, useLines } from './useLines';

/** Who works on the carriers. All parts of the page show the same people, so they ask together, whenever something about the lines is new. */
interface State { crew: Crew | null; error: Error | null }
let state: State = { crew: null, error: null };
let asked = 0;
const listeners = new Set<() => void>();
const show = (next: State) => { state = next; for (const tell of listeners) tell(); };

export async function reloadCrew(): Promise<void> {
  const mine = ++asked;
  try {
    const crew = await getCrew();
    if (mine === asked) show({ crew, error: null });
  } catch (e) {
    if (mine === asked) show({ crew: state.crew, error: e instanceof Error ? e : new Error(String(e)) });
  }
}

// Nobody asks while nobody looks. Another player on this device must not see the people of the one before.
onLines((lines) => {
  if (lines === null) { asked++; show({ crew: null, error: null }); } else if (listeners.size) void reloadCrew();
});

function listen(tell: () => void) {
  const isFirst = !listeners.size;
  listeners.add(tell);
  if (isFirst) void reloadCrew();
  return () => { listeners.delete(tell); };
}
const quiet = () => () => {};
const seen = () => state;

/** An older server has no crew, and is not asked. */
export function useCrew(): State {
  const has = useLines()?.lines.some((l) => l.carriers.some((c) => c.crew)) ?? false;
  return useSyncExternalStore(has ? listen : quiet, seen, seen);
}
