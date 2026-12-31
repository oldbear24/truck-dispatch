import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type Draft, getDraft, type Truck } from '../api';
import { whereabouts } from '../fleet';

// The drafts that this page has seen, so that the board can show them without asking for each vehicle again and again.
let known: ReadonlyMap<number, Draft> = new Map();
const listeners = new Set<() => void>();
export const seen = () => known;
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

export function knowDraft(draft: Draft): void {
  known = new Map(known).set(draft.truckId, draft);
  for (const tell of listeners) tell();
}
function forgetDraft(truckId: number): void {
  if (!known.has(truckId)) return;
  known = new Map([...known].filter(([id]) => id !== truckId));
  for (const tell of listeners) tell();
}
/** Another player on this device must not see them. */
export function forgetDrafts(): void {
  known = new Map();
  for (const tell of listeners) tell();
}

/** Changes whenever the draft of a truck has to be worked out again. */
export const draftTrigger = (truck: Truck | undefined) => (truck ? `${whereabouts([truck])} ${truck.trip?.arrivesAt} ${truck.driver?.name}` : '');

/**
 * Asks for the drafts of a fleet, one after the other, and tells knowDraft. A vehicle is asked for again only after something
 * has happened to it, or if there was no answer.
 * @param asked What each vehicle was like when its draft was asked for. This changes it.
 */
export async function askDrafts(fleet: readonly Truck[], asked: Map<number, string>, isOver: () => boolean, get = getDraft): Promise<void> {
  for (const truck of fleet) {
    const now = `${draftTrigger(truck)} ${truck.draft?.version}`;
    if (!truck.steps || asked.get(truck.id) === now) continue;
    // The live connection says that there is nothing in it, so nobody has to ask.
    if (truck.draft?.steps === 0) { asked.set(truck.id, now); forgetDraft(truck.id); continue; }
    const draft = await get(truck.id).catch(() => null);
    if (isOver()) return;
    if (draft) { asked.set(truck.id, now); knowDraft(draft); }
  }
}

/** All drafts of the fleet. Each one is asked for once, one after the other, and again only after something has happened to its vehicle. */
export function useKnownDrafts(fleet: readonly Truck[]): ReadonlyMap<number, Draft> {
  const drafts = useSyncExternalStore(listen, seen, seen);
  const asked = useRef(new Map<number, string>());
  const latest = useRef(fleet);
  latest.current = fleet;
  const trigger = fleet.map((t) => `${draftTrigger(t)} ${t.draft?.version}`).join();
  useEffect(() => {
    let isOver = false;
    void askDrafts(latest.current, asked.current, () => isOver);
    return () => { isOver = true; };
  }, [trigger]);
  return drafts;
}
