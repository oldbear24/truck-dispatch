import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type Draft, getDraft, type Truck } from '../api';
import { whereabouts } from '../fleet';

// The drafts that this page has seen, so that the board can show them without asking for each vehicle again and again.
let known: ReadonlyMap<number, Draft> = new Map();
const listeners = new Set<() => void>();
const seen = () => known;
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

export function knowDraft(draft: Draft): void {
  known = new Map(known).set(draft.truckId, draft);
  for (const tell of listeners) tell();
}
/** Another player on this device must not see them. */
export function forgetDrafts(): void {
  known = new Map();
  for (const tell of listeners) tell();
}

/** Changes whenever the draft of a truck has to be worked out again. */
export const draftTrigger = (truck: Truck | undefined) => (truck ? `${whereabouts([truck])} ${truck.trip?.arrivesAt} ${truck.driver?.name}` : '');

/** All drafts of the fleet. Each one is asked for once, one after the other, and again only after something has happened to its vehicle. */
export function useKnownDrafts(fleet: readonly Truck[]): ReadonlyMap<number, Draft> {
  const drafts = useSyncExternalStore(listen, seen, seen);
  const asked = useRef(new Map<number, string>());
  const latest = useRef(fleet);
  latest.current = fleet;
  const trigger = fleet.map(draftTrigger).join();
  useEffect(() => {
    let isOver = false;
    (async () => {
      for (const truck of latest.current) {
        const now = draftTrigger(truck);
        if (!truck.steps || asked.current.get(truck.id) === now) continue;
        const draft = await getDraft(truck.id).catch(() => null);
        if (isOver) return;
        if (draft) { asked.current.set(truck.id, now); knowDraft(draft); }
      }
    })();
    return () => { isOver = true; };
  }, [trigger]);
  return drafts;
}
