import type { Answer, Order } from './worker';

// The workers that make the land. One of them can die, for example because its file could not be loaded. Then another one takes its place,
// or everybody would wait for its answers for ever.

type Asked = { do: 'begin' | 'spots' };
/** So often, one of them gets another chance, and so many milliseconds later each time. */
export const pauses: readonly number[] = [500, 4000, 15_000];

export class Helpers {
  private all: Worker[];
  private begin: Extract<Order, Asked> | null = null;
  private spots: Extract<Order, Asked> | null = null;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private deaths: number[];

  /** `onLost` comes when what one of them had to do is never done. */
  constructor(count: number, private make: () => Worker, private onAnswer: (answer: Answer) => void, private onLost: () => void) {
    this.deaths = Array.from({ length: count }, () => 0);
    this.all = this.deaths.map((_, i) => this.start(i));
  }
  get length(): number { return this.all.length; }

  private start(i: number): Worker {
    const worker = this.make();
    worker.onmessage = ({ data }: MessageEvent<Answer>) => { this.onAnswer(data); };
    worker.onerror = (e) => { e.preventDefault(); this.replace(i, worker); };
    if (this.begin) worker.postMessage(this.begin);
    if (this.spots) worker.postMessage(this.spots);
    return worker;
  }
  private replace(i: number, worker: Worker): void {
    if (this.all[i] !== worker) return;
    console.warn('A worker for the land has stopped.');
    worker.onerror = null;
    worker.terminate();
    const pause = pauses[this.deaths[i]!++];
    if (pause === undefined) return;
    const timer = setTimeout(() => { this.timers.delete(timer); this.all[i] = this.start(i); this.onLost(); }, pause);
    this.timers.add(timer);
  }

  /** For all of them, and for each one that comes later. */
  tellAll(order: Extract<Order, Asked>): void {
    if (order.do === 'begin') this.begin = order; else this.spots = order;
    for (const worker of this.all) worker.postMessage(order);
  }
  tell(i: number, order: Exclude<Order, Asked>): void { this.all[i % this.all.length]!.postMessage(order); }

  dispose(): void {
    for (const timer of this.timers) clearTimeout(timer);
    for (const worker of this.all) { worker.onerror = null; worker.terminate(); }
  }
}
