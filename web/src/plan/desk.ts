import { bookDraft, type Draft, DraftFails, type DraftStep, type DraftStepView, getDraft, Refused, saveDraft } from '../api';
import { Keys } from '../decision';

/** One step in the page. It keeps its key while the player moves it, and its last numbers until the server has worked out new ones. */
export interface Item { key: number; step: DraftStep; view: DraftStepView | null }

export interface DeskState {
  draft: Draft | null;
  items: readonly Item[];
  error: Error | null;
  /** What the player has to know about the last thing that happened, such as a load that is gone. */
  note: string | null;
  /** The server is working out the numbers. */
  isBusy: boolean;
  isBooking: boolean;
}

export interface DraftServer { get: typeof getDraft; save: typeof saveDraft; book: typeof bookDraft }
const real: DraftServer = { get: getDraft, save: saveDraft, book: bookDraft };

const keys = new Keys();
let last = 0;
const itemOf = (step: DraftStep, view: DraftStepView | null = null): Item => ({ key: ++last, step, view });
const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The answer of the server for the steps that were sent. */
const withViews = (items: readonly Item[], steps: readonly DraftStepView[]): Item[] =>
  steps.map((view, i) => ({ key: items.length === steps.length ? items[i]!.key : ++last, step: view, view }));

/** Whether the server refuses to book this step. One of them stops the whole draft. */
export const isStuck = ({ view }: Pick<Item, 'view'>): boolean => view !== null && view.state !== 'ok';

/**
 * The draft of one truck. Every change goes to the server at once, which works out all sums. While an answer is on its
 * way, the player can go on, and only the last state is sent then.
 */
export class DraftDesk {
  private state: DeskState = { draft: null, items: [], error: null, note: null, isBusy: false, isBooking: false };
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private isSending = false;
  /** Counts the changes of the player, so that a slow answer never takes one back. */
  private changes = 0;

  /** @param onDraft Hears about every draft that the server sends. */
  constructor(readonly truckId: number, private readonly onDraft: (draft: Draft) => void, private readonly server: DraftServer = real) {}

  readonly listen = (tell: () => void) => { this.listeners.add(tell); return () => { this.listeners.delete(tell); }; };
  readonly now = () => this.state;

  private set(change: Partial<DeskState>): void {
    this.state = { ...this.state, ...change };
    for (const tell of this.listeners) tell();
  }

  private show(draft: Draft, sent: readonly Item[]): void {
    this.version = draft.version;
    this.set({ draft, items: withViews(sent, draft.steps) });
    this.onDraft(draft);
  }

  /** The live connection knows of a newer one, for example from another page. */
  readonly heard = (version: number) => { if (version > this.version && !this.state.isBooking) void this.load(); };

  readonly load = async (): Promise<void> => {
    if (this.isSending) return;
    const before = this.changes;
    try {
      const draft = await this.server.get(this.truckId);
      // The player has changed something since, or this answer is older than what is here.
      if (this.changes !== before || this.isSending || draft.version < this.version) return;
      this.show(draft, this.state.items);
      this.set({ error: null });
    } catch (e) {
      this.set({ error: e instanceof Error ? e : new Error(String(e)) });
    }
  };

  private async send(): Promise<void> {
    if (this.isSending) return;
    this.isSending = true;
    this.set({ isBusy: true });
    try {
      for (;;) {
        const [at, sent] = [this.changes, this.state.items];
        const draft = await this.server.save(this.truckId, this.version, sent.map((i) => i.step));
        this.version = draft.version;
        if (this.changes !== at) continue;
        this.show(draft, sent);
        this.set({ error: null });
        break;
      }
    } catch (e) {
      this.isSending = false;
      this.changes++;
      this.set({ note: textOf(e) });
      // Somebody has changed it on another page, or one step was not possible. What the server has is right.
      await this.load();
    } finally {
      this.isSending = false;
      this.set({ isBusy: false });
    }
  }

  /** Changes the steps, and shows the new order at once. The numbers follow. */
  private change(make: (items: Item[]) => Item[]): void {
    if (this.state.isBooking || !this.state.draft) return;
    this.changes++;
    this.set({ items: make([...this.state.items]), note: null });
    void this.send();
  }

  readonly add = (steps: DraftStep[]) => this.change((all) => [...all, ...steps.map((s) => itemOf(s))]);
  readonly remove = (key: number) => this.change((all) => all.filter((i) => i.key !== key));
  readonly replace = (key: number, step: DraftStep) => this.change((all) => all.map((i) => (i.key === key ? { ...i, step } : i)));
  /** Puts a step at another place, counted from 0. */
  readonly move = (key: number, to: number) => this.change((all) => {
    const at = all.findIndex((i) => i.key === key);
    const [one] = at < 0 ? [] : all.splice(at, 1);
    return one ? all.toSpliced(Math.max(0, Math.min(all.length, to)), 0, one) : all;
  });
  readonly clear = () => this.change(() => []);
  /** Takes out everything that the server would not book. The numbers of the others do not count it already. */
  readonly clean = () => this.change((all) => all.filter((i) => !isStuck(i)));

  /** Books all of it or nothing. True if it has worked. */
  readonly book = async (): Promise<boolean> => {
    const { draft, isBooking, isBusy } = this.state;
    if (isBooking || isBusy || !draft) return false;
    this.set({ isBooking: true, note: null });
    const about = `draft-${this.truckId}`;
    try {
      await this.server.book(draft, keys.keyFor(about, [draft.version, draft.steps.map((s) => s.plan?.income ?? 0)]));
      keys.done(about);
      await this.load();
      return true;
    } catch (e) {
      this.set({ note: textOf(e) });
      if (e instanceof DraftFails) {
        keys.done(about);
        this.show(e.draft, this.state.items);
      } else if (e instanceof Refused) await this.load();
      return false;
    } finally {
      this.set({ isBooking: false });
    }
  };
}
