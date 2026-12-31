import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { DraftDesk } from './desk';
import { knowDraft } from './known';

const refreshEvery = 60_000;

/**
 * The draft of one truck, see desk.ts.
 * @param trigger Changes when something about the truck has changed, so that its draft looks different now.
 */
export function useDraft(truckId: number, trigger: unknown) {
  const desk = useMemo(() => new DraftDesk(truckId, knowDraft), [truckId]);
  const state = useSyncExternalStore(desk.listen, desk.now, desk.now);
  useEffect(() => {
    void desk.load();
    const timer = setInterval(() => { if (!document.hidden) void desk.load(); }, refreshEvery);
    return () => clearInterval(timer);
  }, [desk, trigger]);
  const { add, remove, replace, move, clear, clean, book, load: reload } = desk;
  return { ...state, add, remove, replace, move, clear, clean, book, reload };
}
