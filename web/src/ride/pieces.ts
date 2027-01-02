import type { Path } from './path';

// The land and the road come in pieces, which are made ahead of the truck and forgotten behind it. A piece holds only numbers, so
// that a worker can make it.

/** Everything that has a colour of its own. The scene decides which one, because it knows the season. */
export const tones = [
  'earth', 'grain', 'straw', 'green', 'fresh', 'soil', 'rape', 'meadow', 'hay', 'park', 'scrub', 'forest', 'town', 'works', 'sand', 'paved', 'water', 'track', 'gravel', 'lane', 'side',
  'asphalt', 'shoulder', 'line', 'verge', 'bank', 'steel', 'concrete', 'deck', 'tunnel', 'light', 'court',
] as const;
export type Tone = (typeof tones)[number];

/** Triangles with a tone for each corner. X and Z are counted from the corner of the piece. */
export interface Mesh { position: Float32Array; tone: Uint8Array; index: Uint32Array }

/** Things that stand there many times. */
export type Thing =
  | 'fir' | 'leafy' | 'bush' | 'post' | 'lamp'
  /** A house with a gable, one with a shop below, and one with a flat roof. */
  | 'house' | 'shop' | 'block' | 'church' | 'column'
  | 'hall' | 'chimney' | 'silo' | 'crane' | 'containers' | 'winding'
  /** Only between high mountains. */
  | 'hut' | 'fence' | 'haystack' | 'cow' | 'flowers' | 'rock'
  /** Not a thing, but a free spot where something for the album can stand, see finds.ts: its width is the room around it, its height the ground, and its depth the way to the own road. */
  | 'spot'
  /** A wagon of a train on a railway. All wagons of one train have the same shade. */
  | 'wagon';
/** Numbers for each thing: x, y, z, turn, width, height, depth, and a value from 0 to 1 for its colour. */
export const each = 8;
export type Things = Partial<Record<Thing, Float32Array>>;

export interface Piece { x: number; z: number; /** The bare land, and what is painted on it, one over the other: fields and rivers, small ones that one sees only from near by, roads, and the lines on them, also only from near by. */ base: Mesh; mesh: Mesh; detail: Mesh; roads: Mesh; lines: Mesh; things: Things }

export class MeshBuilder {
  private position: number[] = [];
  private tone: number[] = [];
  private index: number[] = [];

  /** Flat corners, joined by triangles. */
  add(corners: readonly number[], triangles: readonly number[], tone: Tone): void {
    const start = this.tone.length;
    const id = tones.indexOf(tone);
    this.position.push(...corners);
    for (let i = 0; i < corners.length; i += 3) this.tone.push(id);
    for (const corner of triangles) this.index.push(start + corner);
  }

  /** Four corners, seen from its front against the clock. */
  quad(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], tone: Tone): void {
    this.add([...a, ...b, ...c, ...d], [0, 1, 2, 0, 2, 3], tone);
  }

  /** A box that stands on `y`, with its length along a direction. Its lower side is only there if somebody can see it. */
  box([x, y, z]: readonly [number, number, number], [long, high, wide]: readonly [number, number, number], [dx, dz]: readonly [number, number], tone: Tone, isOpenBelow = true): void {
    const at = (a: number, up: number, b: number) => [x + dx * a * long / 2 - dz * b * wide / 2, y + up * high, z + dz * a * long / 2 + dx * b * wide / 2];
    this.quad(at(-1, 1, -1), at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), tone);
    this.quad(at(-1, 0, 1), at(1, 0, 1), at(1, 1, 1), at(-1, 1, 1), tone);
    this.quad(at(1, 0, -1), at(-1, 0, -1), at(-1, 1, -1), at(1, 1, -1), tone);
    this.quad(at(1, 0, 1), at(1, 0, -1), at(1, 1, -1), at(1, 1, 1), tone);
    this.quad(at(-1, 0, -1), at(-1, 0, 1), at(-1, 1, 1), at(-1, 1, -1), tone);
    if (!isOpenBelow) this.quad(at(-1, 0, -1), at(1, 0, -1), at(1, 0, 1), at(-1, 0, 1), tone);
  }

  build(): Mesh {
    return { position: new Float32Array(this.position), tone: new Uint8Array(this.tone), index: new Uint32Array(this.index) };
  }
}

export class ThingsBuilder {
  private lists: Partial<Record<Thing, number[]>> = {};

  add(thing: Thing, ...numbers: [x: number, y: number, z: number, turn: number, width: number, height: number, depth: number, shade: number]): void {
    (this.lists[thing] ??= []).push(...numbers);
  }

  /** Where some kinds of things stand. */
  placesOf(kinds: readonly Thing[]): [x: number, z: number][] {
    return kinds.flatMap((kind) => { const list = this.lists[kind] ?? []; return Array.from({ length: list.length / each }, (_, i): [number, number] => [list[i * each]!, list[i * each + 2]!]); });
  }

  build(): Things {
    return Object.fromEntries(Object.entries(this.lists).map(([thing, list]) => [thing, new Float32Array(list)]));
  }
}

/** Finds the way of the truck near a place. The samples are sorted into large squares, because a road can have many thousands. */
export class Near {
  private squares = new Map<number, number[]>();

  constructor(private path: Path, private size = 48) {
    for (let i = 0; i < path.count; i++) {
      const key = this.keyOf(path.x[i]!, path.z[i]!);
      const list = this.squares.get(key);
      if (list) list.push(i);
      else this.squares.set(key, [i]);
    }
  }

  /** Some samples have got another place. */
  move(from: number, to: number, change: () => void): void {
    for (let i = from; i <= to; i++) { const list = this.squares.get(this.keyOf(this.path.x[i]!, this.path.z[i]!))!; list.splice(list.indexOf(i), 1); }
    change();
    for (let i = from; i <= to; i++) { const key = this.keyOf(this.path.x[i]!, this.path.z[i]!); const list = this.squares.get(key); if (list) list.push(i); else this.squares.set(key, [i]); }
  }

  private keyOf(x: number, z: number): number {
    return Math.floor(x / this.size) * 1_000_003 + Math.floor(z / this.size);
  }

  /** The closest sample to a place, or -1 if none is within `most` metres. It looks around the place in larger and larger rings. */
  closest(px: number, pz: number, most: number): number {
    const { x, z } = this.path;
    let [best, at] = [most * most, -1];
    const [a, b] = [Math.floor(px / this.size), Math.floor(pz / this.size)];
    for (let ring = 0; (ring - 1) * this.size < Math.sqrt(best); ring++) {
      for (let u = -ring; u <= ring; u++) for (let v = -ring; v <= ring; v += Math.abs(u) === ring || !ring ? 1 : 2 * ring) {
        for (const i of this.squares.get((a + u) * 1_000_003 + b + v) ?? []) {
          const d = (x[i]! - px) ** 2 + (z[i]! - pz) ** 2;
          if (d < best || (d === best && i < at)) [best, at] = [d, i];
        }
      }
    }
    return at;
  }

  /** All samples in a box and up to `more` metres around it. */
  within([left, top, right, bottom]: readonly [number, number, number, number], more: number): number[] {
    const found: number[] = [];
    const { x, z } = this.path;
    for (let a = Math.floor((left - more) / this.size); a <= Math.floor((right + more) / this.size); a++) {
      for (let b = Math.floor((top - more) / this.size); b <= Math.floor((bottom + more) / this.size); b++) {
        for (const i of this.squares.get(a * 1_000_003 + b) ?? []) if (x[i]! > left - more && x[i]! < right + more && z[i]! > top - more && z[i]! < bottom + more) found.push(i);
      }
    }
    return found;
  }
}

/** How far a place is from some samples of the way, and on which side: positive on the right one. */
export function besideWay({ x, z, count }: Path, samples: readonly number[], px: number, pz: number): number {
  let [best, at] = [Infinity, -1];
  for (const i of samples) {
    const d = (x[i]! - px) ** 2 + (z[i]! - pz) ** 2;
    if (d < best) [best, at] = [d, i];
  }
  if (at < 0) return Infinity;
  const [a, b] = [Math.max(0, at - 1), Math.min(count - 1, at + 1)];
  const side = (x[b]! - x[a]!) * (pz - z[at]!) - (z[b]! - z[a]!) * (px - x[at]!);
  return Math.sqrt(best) * (side < 0 ? -1 : 1);
}
