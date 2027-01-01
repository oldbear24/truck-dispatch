// What the workers of the 3D map have to do. Each of them gets only few orders at a time, so that the land right in front of the eyes
// never waits behind a long list for a place that one has already left.

export interface Task { key: string; x: number; y: number }

/** One is being made, and the next one lies ready. */
const each = 2;

export class Orders<T extends Task> {
  private open = new Map<string, number>();
  private counts: number[];
  /** What one sees and what is missing, the most urgent first. */
  private wanted: T[] = [];
  private most = 0;
  /** Nobody needs them now, so they wait until a worker has nothing else to do. */
  private spare: T[] = [];

  constructor(workers: number, private send: (worker: number, order: T) => void) {
    this.counts = Array.from({ length: workers }, () => 0);
  }

  get size(): number { return this.open.size; }
  get hasSpare(): boolean { return this.spare.length > 0; }
  has(key: string): boolean { return this.open.has(key); }

  /** A tile always goes to the same worker, which already knows it. */
  private workerOf({ x, y }: { x: number; y: number }): number { return (x + (y % 2)) % this.counts.length; }

  hasRoom(at: { x: number; y: number }): boolean { return this.counts[this.workerOf(at)]! < each; }

  tell(order: T): void {
    const worker = this.workerOf(order);
    this.open.set(order.key, worker);
    this.counts[worker]!++;
    this.send(worker, order);
  }

  /**
   * All that is needed now, and how many orders may be open for it. It takes the place of the last list, so nobody makes land that one has left.
   * With each answer, the next one goes out at once, and not only with the next picture.
   */
  want(list: readonly T[], most: number): void {
    [this.wanted, this.most] = [[...list], most];
    this.next();
  }
  private next(): void {
    this.wanted = this.wanted.filter((order) => {
      if (this.open.has(order.key)) return false;
      if (this.open.size >= this.most || !this.hasRoom(order)) return true;
      this.tell(order);
      return false;
    });
  }

  /** For later: `fill` sends it when the worker of this tile is free. */
  tellLater(order: T): void {
    this.spare.push(order);
  }

  done(key: string): void {
    const worker = this.open.get(key);
    if (worker === undefined) return;
    this.open.delete(key);
    this.counts[worker]!--;
    this.next();
  }

  /** Gives work from the list for later to every worker without any. */
  fill(): void {
    if (this.wanted.length) return;
    for (const order of [...this.spare]) {
      if (this.counts[this.workerOf(order)]) continue;
      this.spare.splice(this.spare.indexOf(order), 1);
      this.tell(order);
    }
  }
}
