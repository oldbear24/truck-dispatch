import { Grid } from './grid';
import type { Tile } from './tile';
import type { Town } from './town';

// To plan where the houses, the bridges and everything else of a tile stand takes longer than all the rest together. So the browser keeps
// these plans on the disk. They are only used again for exactly the same map, the same places of the game, and the same version of the game.

export interface Plan { tile: Tile; town: Town }

/**
 * How many metres a tile is wide. In reality that gets less with each step to the north. The land has one measure everywhere, which is that of
 * the place where the map was opened. There are only a few of them, so that plans from the last time fit. At most, a length is 2% off.
 */
export const tileMetres = (lat: number, zoom: number): number => (40_075_016.7 * Math.cos((Math.round(lat / 2) * 2 * Math.PI) / 180)) / 2 ** zoom;
/** The name of a plan. All its places are in metres, so one with another measure is another plan. `lots` are the places of the game in it. */
export const planName = (x: number, y: number, size: number, lots: readonly unknown[]): string => `${x} ${y} ${size.toFixed(3)} ${JSON.stringify(lots)}`;

/** All plans together may count so many bytes. The browser packs them, so on the disk it is less than half. The ones that were not used for the longest time go first. */
export const mostBytes = 420 * 1024 * 1024;
const [plans, notes] = ['plans', 'notes'];
interface Note { key: string; version: string; used: number; bytes: number }

/** A grid is mostly the same value many times, so only the changes are kept. */
export interface Runs { size: number; cell: number; values: Uint8Array; lengths: Uint32Array }
export function packGrid({ size, cell, cells }: Grid): Runs {
  const [values, lengths]: [number[], number[]] = [[], []];
  for (let from = 0; from < cells.length;) {
    const value = cells[from]!;
    let to = from + 1;
    while (to < cells.length && cells[to] === value) to++;
    values.push(value);
    lengths.push(to - from);
    from = to;
  }
  return { size, cell, values: Uint8Array.from(values), lengths: Uint32Array.from(lengths) };
}
export function unpackGrid({ size, cell, values, lengths }: Runs): Grid {
  const grid = new Grid(size, cell);
  let at = 0;
  lengths.forEach((length, i) => { grid.cells.fill(values[i]!, at, at + length); at += length; });
  return grid;
}

interface Packed { tile: Tile; town: Omit<Town, 'ground' | 'taken' | 'airfield'> & { airfield: (Omit<NonNullable<Town['airfield']>, 'quiet'> & { quiet: Runs }) | null }; ground: Runs; taken: Runs }
// Tile and town are kept as one piece, so that a road in the one is still the same road in the other.
export const pack = ({ tile, town: { ground, taken, airfield, ...town } }: Plan): Packed => ({ tile, town: { ...town, airfield: airfield && { ...airfield, quiet: packGrid(airfield.quiet) } }, ground: packGrid(ground), taken: packGrid(taken) });
export const unpack = ({ tile, town: { airfield, ...town }, ground, taken }: Packed): Plan => ({ tile, town: { ...town, airfield: airfield && { ...airfield, quiet: unpackGrid(airfield.quiet) }, ground: unpackGrid(ground), taken: unpackGrid(taken) } });

/** About how much room something takes on the disk. */
export function bytesOf(value: unknown, seen = new Set<unknown>()): number {
  if (typeof value === 'string') return value.length + 4;
  if (typeof value !== 'object' || value === null) return 9;
  if (ArrayBuffer.isView(value)) return value.byteLength + 16;
  if (seen.has(value)) return 4;
  seen.add(value);
  if (value instanceof Map) { let sum = 8; for (const [k, v] of value) sum += bytesOf(k, seen) + bytesOf(v, seen); return sum; }
  if (Array.isArray(value)) { let sum = 8; for (const v of value) sum += bytesOf(v, seen); return sum; }
  let sum = 8;
  for (const [k, v] of Object.entries(value)) sum += k.length + 2 + bytesOf(v, seen);
  return sum;
}

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((yes, no) => { request.onsuccess = () => yes(request.result); request.onerror = () => no(request.error ?? new Error('The store of the land does not answer.')); });
const ended = (t: IDBTransaction): Promise<void> => new Promise((yes, no) => { t.oncomplete = () => yes(); t.onerror = t.onabort = () => no(t.error ?? new Error('The store of the land is full.')); });

/** The disk is only quicker than planning again. So nobody waits long for it, also if the browser never answers. */
export const within = <T>(promise: Promise<T>, most: number): Promise<T> => new Promise((yes, no) => { const timer = setTimeout(() => no(new Error('The store of the land does not answer.')), most); promise.then(yes, no).finally(() => clearTimeout(timer)); });
const patience = 4000;

/** Keeps plans on the disk. Whatever goes wrong there, the land is simply planned again. */
export class Plans {
  private db: Promise<IDBDatabase | null>;
  private waiting = new Map<string, () => Plan>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isTidy = false;

  constructor(private version: Promise<string>, private most = mostBytes) {
    this.db = within(this.open(), patience).catch(() => null);
  }

  private async open(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return null;
    const request = indexedDB.open('land-3d', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(plans);
      request.result.createObjectStore(notes, { keyPath: 'key' });
    };
    const db = await done(request);
    // Another page with a newer version may change it.
    db.onversionchange = () => { db.close(); this.db = Promise.resolve(null); };
    return db;
  }

  private async keyOf(tile: string): Promise<string> { return `${await this.version} ${tile}`; }

  async get(tile: string): Promise<Plan | null> { return within(this.find(tile), patience).catch(() => null); }
  private async find(tile: string): Promise<Plan | null> {
    try {
      const db = await this.db;
      if (!db) return null;
      const key = await this.keyOf(tile);
      const t = db.transaction([plans, notes], 'readwrite', { durability: 'relaxed' });
      const packed = await done<Packed | undefined>(t.objectStore(plans).get(key));
      if (!packed) return null;
      const note = await done<Note | undefined>(t.objectStore(notes).get(key));
      if (note) t.objectStore(notes).put({ ...note, used: Date.now() });
      return unpack(packed);
    } catch { return null; }
  }

  /** Keeps a plan, as soon as there is nothing more important to do. */
  keep(tile: string, plan: () => Plan): void {
    this.waiting.set(tile, plan);
    this.later();
  }
  /** Something more important has come. */
  later(): void {
    clearTimeout(this.timer);
    if (this.waiting.size) this.timer = setTimeout(() => void this.write(), 350);
  }

  private async write(): Promise<void> {
    const [next] = this.waiting;
    if (!next) return;
    const [tile, plan] = next;
    this.waiting.delete(tile);
    try {
      const db = await this.db;
      if (!db) return void this.waiting.clear();
      const [key, version] = [await this.keyOf(tile), await this.version];
      const packed = pack(plan());
      const t = db.transaction([plans, notes], 'readwrite', { durability: 'relaxed' });
      t.objectStore(plans).put(packed, key);
      t.objectStore(notes).put({ key, version, used: Date.now(), bytes: bytesOf(packed) } satisfies Note);
      await ended(t);
      await this.tidy(db, version);
    } catch { /* The next one may have room again. */ }
    this.later();
  }

  /** Throws away what belongs to an older version, and the oldest ones when there is too much. */
  private async tidy(db: IDBDatabase, version: string): Promise<void> {
    const t = db.transaction([plans, notes], 'readwrite', { durability: 'relaxed' });
    const all = await done<Note[]>(t.objectStore(notes).getAll());
    const old = tooMuch(all, version, this.most, this.isTidy);
    this.isTidy = true;
    for (const key of old) { t.objectStore(plans).delete(key); t.objectStore(notes).delete(key); }
    await ended(t);
  }
}

/** The keys that have to go. */
export function tooMuch(all: readonly Note[], version: string, most: number, isTidy = false): string[] {
  const old = isTidy ? [] : all.filter((n) => n.version !== version);
  const own = all.filter((n) => !old.includes(n)).sort((a, b) => a.used - b.used);
  let sum = own.reduce((s, n) => s + n.bytes, 0);
  const gone: Note[] = [];
  // Some room more than needed, so that this does not happen with each new one.
  if (sum > most) while (own.length && sum > most * 0.9) { const first = own.shift()!; gone.push(first); sum -= first.bytes; }
  return [...old, ...gone].map((n) => n.key);
}
