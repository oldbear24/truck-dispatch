import { useCallback, useEffect, useRef, useState } from 'react';
import { bookDraft, type Draft, DraftFails, type DraftStep, type DraftStepView, getDraft, Refused, saveDraft } from '../api';
import { Keys } from '../decision';
import { knowDraft } from './known';

/** One step in the page. It keeps its key while the player moves it, and its last numbers until the server has worked out new ones. */
export interface Item { key: number; step: DraftStep; view: DraftStepView | null }

const refreshEvery = 60_000;
const keys = new Keys();
let last = 0;
const itemOf = (step: DraftStep, view: DraftStepView | null = null): Item => ({ key: ++last, step, view });

/** The answer of the server for the steps that were sent. */
const withViews = (items: readonly Item[], steps: readonly DraftStepView[]): Item[] =>
  steps.map((view, i) => ({ key: items.length === steps.length ? items[i]!.key : ++last, step: view, view }));

/**
 * The draft of one truck. Every change goes to the server at once, which works out all sums. While an answer is on its
 * way, the player can go on, and only the last state is sent then.
 * @param trigger Changes when something about the truck has changed, so that its draft looks different now.
 */
export function useDraft(truckId: number, trigger: unknown) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<Error | null>(null);
  /** What the player has to know about the last thing that happened, such as a load that is gone. */
  const [note, setNote] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);
  const [isBooking, setBooking] = useState(false);
  const wanted = useRef<Item[]>([]);
  const version = useRef(0);
  const sending = useRef(false);
  const isOpen = useRef(true);
  /** Counts the changes of the player, so that a slow answer never takes one back. */
  const changes = useRef(0);

  const show = useCallback((d: Draft, sent: readonly Item[]) => {
    version.current = d.version;
    wanted.current = withViews(sent, d.steps);
    setDraft(d);
    setItems(wanted.current);
    knowDraft(d);
  }, []);

  const load = useCallback(async () => {
    if (sending.current) return;
    const before = changes.current;
    try {
      const d = await getDraft(truckId);
      if (!isOpen.current || changes.current !== before || sending.current) return;
      show(d, wanted.current);
      setError(null);
    } catch (e) {
      if (isOpen.current) setError(e instanceof Error ? e : new Error(String(e)));
    }
  }, [truckId, show]);

  useEffect(() => {
    isOpen.current = true;
    return () => { isOpen.current = false; };
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, refreshEvery);
    return () => clearInterval(timer);
  }, [load, trigger]);

  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      for (;;) {
        const [at, sent] = [changes.current, wanted.current];
        const d = await saveDraft(truckId, version.current, sent.map((i) => i.step));
        version.current = d.version;
        if (!isOpen.current) return;
        if (changes.current !== at) continue;
        show(d, sent);
        setError(null);
        break;
      }
    } catch (e) {
      if (!isOpen.current) return;
      sending.current = false;
      changes.current++;
      setNote(e instanceof Error ? e.message : String(e));
      // Somebody has changed it on another page, or one step was not possible. What the server has is right.
      await load();
    } finally {
      sending.current = false;
      if (isOpen.current) setBusy(false);
    }
  }, [truckId, show, load]);

  /** Changes the steps, and shows the new order at once. The numbers follow. */
  const change = (make: (items: Item[]) => Item[]) => {
    if (isBooking || !draft) return;
    changes.current++;
    wanted.current = make([...wanted.current]);
    setItems(wanted.current);
    setNote(null);
    void send();
  };

  return {
    draft, items, error, note, isBusy, isBooking, reload: load,
    add: (steps: DraftStep[]) => change((all) => [...all, ...steps.map((s) => itemOf(s))]),
    remove: (key: number) => change((all) => all.filter((i) => i.key !== key)),
    replace: (key: number, step: DraftStep) => change((all) => all.map((i) => (i.key === key ? { ...i, step } : i))),
    /** Puts a step at another place, counted from 0. */
    move: (key: number, to: number) => change((all) => {
      const at = all.findIndex((i) => i.key === key);
      const [one] = all.splice(at, 1);
      return one ? all.toSpliced(Math.max(0, Math.min(all.length, to)), 0, one) : all;
    }),
    clear: () => change(() => []),
    /** Books all of it or nothing. True if it has worked. */
    book: async (): Promise<boolean> => {
      if (isBooking || isBusy || !draft) return false;
      setBooking(true);
      setNote(null);
      const about = `draft-${truckId}`;
      try {
        await bookDraft(draft, keys.keyFor(about, [draft.version, draft.steps.map((s) => s.plan?.income ?? 0)]));
        keys.done(about);
        await load();
        return true;
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e));
        if (e instanceof DraftFails) {
          keys.done(about);
          show(e.draft, wanted.current);
        } else if (e instanceof Refused) await load();
        return false;
      } finally {
        if (isOpen.current) setBooking(false);
      }
    },
  };
}
