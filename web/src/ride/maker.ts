import { alongStreets } from './extend';
import { createSquare, squareSize } from './land';
import { type Circle, findRings } from './rings';
import { goAround, type Ring, withRings } from './round';
import { chance, type Path, seenMore, step } from './path';
import { type Mesh, MeshBuilder, Near, type Piece } from './pieces';
import { createNet, isLoose, runsSeen, type Lifted, liftIn, type Net, type NetLine, type Raised, type Strand } from './net';
import { naturalAt, placeOnMap, type Relief } from './relief';
import { pieceLength, Road, type RoadPiece, unknown } from './road';
import type { Stage } from './signs';
import { Surface } from './surface';
import { type Box, boxOf, isInside, type Land, type Line, type Points, type Town } from './tiles';
import type { Landmark } from './town';

const nothing: Land = { areas: [], lines: [], towns: [] };
/** Metres around a piece in which the land has to be known, because the road begins to rise to a bridge and to go down to a tunnel long before it. */
const around = 460;
/** The middle of a town can be this far away, on another tile, and still decide what its houses look like. */
const townsWithin = 450;
/** Metres between two points of the land in the distance, and how many of them it goes to each side. */
export const [farStep, farSteps] = [130, 19];
/** Tiles that stay in memory. */
const mostTiles = 22;
/** Metres around a tile in which a roundabout can change something in it. */
const ringMore = 70;
/** Metres around a tile in which the first or the last place can matter for it. */
const endMore = 520;
/** Some samples of the way have got other places. */
export interface Change { from: number; x: Float64Array; z: Float64Array; ring?: Ring }
/** Metres around a tile in which other roads can change something in it. */
const netMore = 270;

/** The smallest value of each sample. */
const closest = (all: readonly ReadonlyMap<number, number>[]) => {
  const [first = new Map<number, number>(), ...others] = all;
  if (!others.length) return first as Map<number, number>;
  const sum = new Map(first);
  for (const map of others) for (const [i, v] of map) sum.set(i, Math.min(sum.get(i) ?? Infinity, v));
  return sum;
};
const noneLifted = (): Lifted => ({ parts: [], above: [], joined: { right: new Set(), far: new Set() }, below: new Set(), beside: { right: new Map(), far: new Map() }, level: { right: new Set(), far: new Set() }, mouths: [], arms: [] });

/** Makes the land and the road in pieces, and loads the tiles that they need. It runs in a worker, and in tests without one. */
export class Maker {
  private tiles = new Map<string, Promise<Land>>();
  private lands = new Map<string, Land>();
  private near: Near;
  readonly road: Road;
  private surface: Surface;
  private nets = new Map<string, Net>();
  /** Tiles as the map has them, and the roundabouts that were found so far. */
  private plain = new Map<string, Promise<Land>>();
  readonly rings: Ring[] = [];
  /** The start and the end of the way, as soon as the streets there are known. */
  private ends: [Promise<void>?, Promise<void>?] = [];
  private lifts = new WeakMap<Net, Map<number, Lifted>>();

  /** `load` gives the land of a tile. A tile that is not there is empty land. */
  constructor(private path: Path, stages: readonly Stage[], private marks: readonly Landmark[], private load: (x: number, y: number) => Promise<Land>, private relief: Relief | null = null, private onWay: (change: Change) => void = () => {}) {
    this.near = new Near(path);
    const landsAt = (box: Box) => this.keysIn(box).map((key) => this.lands.get(key) ?? unknown);
    this.road = new Road(path, stages, landsAt, (x, z) => naturalAt(relief, path.frame, x, z));
    this.surface = new Surface(path, this.near, relief, this.road, landsAt);
    this.road.rings = this.rings;
    this.road.surfaceAt = (x, z) => this.surface.heightAt(x, z);
    this.road.liftedAt = (piece) => this.liftedAt(piece);
  }

  async square(column: number, row: number): Promise<Piece> {
    const size = squareSize(this.path.frame);
    const box: Box = [column * size, row * size, (column + 1) * size, (row + 1) * size];
    const samples = this.near.within(box, 235);
    const parts = [...new Set(samples.map((i) => Math.floor(i / pieceLength)))];
    const wide: Box = [box[0] - townsWithin, box[1] - townsWithin, box[2] + townsWithin, box[3] + townsWithin];
    // The bed of the road is known where all of its kinds, bridges and tunnels are.
    const own = this.keysIn([box[0] + 1, box[1] + 1, box[2] - 1, box[3] - 1])[0]!;
    await Promise.all([this.ready(wide), ...parts.map((p) => this.ready(this.road.boxOf(p * pieceLength, (p + 1) * pieceLength, around))), this.netReady(own)]);
    const net = this.netOf(own);
    const land = this.lands.get(own) ?? nothing;
    const isSame = (a: Town, b: Town) => a.name === b.name && Math.hypot(a.x - b.x, a.z - b.z) < 50;
    const towns = this.keysIn(wide).filter((key) => key !== own).flatMap((key) => this.lands.get(key)?.towns ?? []).filter((town, i, all) => !land.towns.some((t) => isSame(t, town)) && all.findIndex((t) => isSame(t, town)) === i);
    return createSquare(land, this.path, this.near, this.surface, column, row, { net, raised: parts.flatMap((p) => this.liftIn(own, p).parts.filter((part) => this.isDrawn(part, own))), towns, marks: this.marks });
  }

  /** The land in the distance, without anything on it: a coarse grid around a place. */
  async far(column: number, row: number): Promise<{ x: number; z: number; mesh: Mesh }> {
    const [x0, z0] = [column * farStep, row * farStep];
    const reach = farStep * farSteps;
    await this.relief?.ready(this.cornersOf([x0 - reach, z0 - reach, x0 + reach, z0 + reach]));
    const mesh = new MeshBuilder();
    const heights = new Map<string, number>();
    const at = (i: number, k: number) => {
      const key = `${i} ${k}`;
      if (!heights.has(key)) heights.set(key, naturalAt(this.relief, this.path.frame, x0 + i * farStep, z0 + k * farStep));
      return heights.get(key)!;
    };
    for (let i = -farSteps; i < farSteps; i++) {
      for (let k = -farSteps; k < farSteps; k++) {
        if (Math.hypot(i + 0.5, k + 0.5) > farSteps) continue;
        const corner = (a: number, b: number) => [a * farStep, at(a, b), b * farStep];
        const patch = (a: number, b: number) => {
          // Forests come in large patches, and more often high up.
          const [x, z] = [column + i + a, row + k + b];
          const wood = 0.6 * chance(Math.floor(x / 3), Math.floor(z / 3), 91) + 0.4 * chance(x, z, 92) + at(i, k) / 700;
          return wood > 0.62 ? 'forest' : wood > 0.45 ? 'meadow' : wood > 0.3 ? 'green' : 'grain';
        };
        mesh.add([...corner(i, k), ...corner(i + 1, k), ...corner(i + 1, k + 1)], [0, 2, 1], patch(0.6, 0.3));
        mesh.add([...corner(i, k), ...corner(i + 1, k + 1), ...corner(i, k + 1)], [0, 2, 1], patch(0.3, 0.6));
      }
    }
    return { x: x0, z: z0, mesh: mesh.build() };
  }

  /** Places that are close enough to each other to find all heights of a box. */
  private cornersOf(box: Box): (readonly [number, number])[] {
    const steps = [0, 0.25, 0.5, 0.75, 1];
    return steps.flatMap((a) => steps.map((b) => placeOnMap(this.path.frame, box[0] + (box[2] - box[0]) * a, box[1] + (box[3] - box[1]) * b)));
  }

  async piece(number: number): Promise<RoadPiece> {
    const keys = this.tilesOf(number);
    await Promise.all([this.ready(this.road.boxOf(number * pieceLength, (number + 1) * pieceLength, around)), ...keys.map((key) => this.netReady(key))]);
    this.road.forget(number - 60);
    return this.road.create(number);
  }

  /** The tiles that the samples of a piece are in. */
  private tilesOf(piece: number): string[] {
    const { path } = this;
    const from = piece * pieceLength;
    return [...new Set(Array.from({ length: pieceLength + 1 }, (_, k) => this.tileAt(Math.min(path.count - 1, from + k))))];
  }

  private tileAt(sample: number): string {
    const { left, top, size } = this.path.frame;
    return `${left + Math.floor(this.path.x[sample]! / size)} ${top + Math.floor(this.path.z[sample]! / size)}`;
  }

  private boxOfTile(key: string): Box {
    const { left, top, size } = this.path.frame;
    const [x, y] = key.split(' ').map(Number) as [number, number];
    return [(x - left) * size, (y - top) * size, (x + 1 - left) * size, (y + 1 - top) * size];
  }

  /** The tiles around one that matter for its roads: only where the own road is near their common edge. */
  private besideTile(key: string): string[] {
    const [x0, z0, x1, z1] = this.boxOfTile(key);
    return this.keysIn([x0 - netMore, z0 - netMore, x1 + netMore, z1 + netMore]).filter((other) => {
      if (other === key) return false;
      const b = this.boxOfTile(other);
      return this.near.within([Math.max(b[0], x0 - netMore), Math.max(b[1], z0 - netMore), Math.min(b[2], x1 + netMore), Math.min(b[3], z1 + netMore)], 230).length > 0;
    });
  }

  private async netReady(key: string): Promise<void> {
    if (this.nets.has(key)) return;
    await this.ready(this.boxOfTile(key).map((v, i) => v + (i < 2 ? 1 : -1)) as Box);
    for (const other of this.besideTile(key)) await this.ready(this.boxOfTile(other).map((v, i) => v + (i < 2 ? 1 : -1)) as Box);
    // The road rises long before a bridge, so what comes behind the tile matters, too.
    const pieces = new Set(this.near.within(this.boxOfTile(key), 0).flatMap((i) => [-6, 0, 6].map((more) => Math.floor(i / pieceLength) + more)));
    await Promise.all([...pieces].filter((p) => p >= 0 && p * pieceLength < this.path.count).map((p) => this.ready(this.road.boxOf(p * pieceLength, (p + 1) * pieceLength, around))));
  }

  /** The other roads in a tile. If something in the map makes no sense, there are none, and the ride goes on. */
  private netOf(key: string): Net {
    let net = this.nets.get(key);
    if (net) return net;
    const [x0, z0, x1, z1] = this.boxOfTile(key);
    const wide: Box = [x0 - netMore, z0 - netMore, x1 + netMore, z1 + netMore];
    const lines = [key, ...this.besideTile(key)].flatMap((k) => (this.lands.get(k)?.lines ?? []).flatMap((line) => cutAtTile(line, this.boxOfTile(k), wide)));
    const waters = [key, ...this.besideTile(key)].flatMap((k) => (this.lands.get(k)?.areas ?? []).filter((a) => a.ground === 'water'));
    const isWater = (x: number, z: number) => waters.some(({ box, rings }) => x > box[0] && x < box[2] && z > box[1] && z < box[3] && isInside(rings, x, z));
    try {
      net = createNet(lines, this.path, this.near, this.road, isWater, this.rings);
    } catch (e) {
      console.warn('The other roads of a tile are left out.', e);
      net = { ways: [], links: new Map(), mouths: [], bends: [], ties: new Map(), bridges: [], rings: [], arms: new Map(), metres: { all: 0, gone: 0 } };
    }
    this.nets.set(key, net);
    for (const old of [...this.nets.keys()].slice(0, -mostTiles)) this.nets.delete(old);
    return net;
  }

  /** What rises above the land beside the way in a tile. All of it is worked out together, because roads hold each other at their height. */
  private liftAll(key: string): Map<number, Lifted> {
    const net = this.netOf(key);
    let all = this.lifts.get(net);
    if (all) return all;
    this.lifts.set(net, all = new Map());
    const samples = this.near.within(this.boxOfTile(key), 0);
    if (!samples.length) return all;
    let lifted = noneLifted();
    try {
      const [first, last] = samples.reduce(([a, b], i) => [Math.min(a, i), Math.max(b, i)], [Infinity, 0]);
      lifted = liftIn(net, this.road, (x, z) => this.surface.heightAt(x, z), first - pieceLength, last + pieceLength);
    } catch (e) {
      console.warn('Some bridges are left out.', e);
    }
    const at = (sample: number): Lifted => {
      const piece = Math.floor(sample / pieceLength);
      if (!all.has(piece)) all.set(piece, { ...lifted, parts: [], mouths: [], arms: [] });
      return all.get(piece)!;
    };
    for (const i of samples) at(i);
    for (const part of lifted.parts) at(part.way.sample[part.at]!).parts.push(part);
    for (const arm of lifted.arms) at(arm.ring.enter).arms.push(arm);
    for (const mouth of lifted.mouths) at(mouth.mouth.way.sample[mouth.mouth.atStart ? 0 : mouth.mouth.way.x.length - 1]!).mouths.push(mouth);
    return all;
  }

  private liftIn(key: string, piece: number): Lifted {
    return this.liftAll(key).get(piece) ?? noneLifted();
  }

  /** Close to the edge of a tile, two nets know a road. The one of the tile that the truck is in there draws it, and the other one leaves it flat. */
  private isDrawn({ way, at }: Pick<Raised, 'way' | 'at'>, key: string): boolean {
    return this.tileAt(Math.floor(way.sample[at]!)) === key;
  }

  /** The same with the net of the tile that each sample is in. */
  private liftedAt(piece: number): Lifted {
    const keys = this.tilesOf(piece);
    const all = keys.map((key) => ({ key, lifted: this.liftIn(key, piece) }));
    return { parts: all.flatMap(({ key, lifted }) => (keys.length === 1 ? lifted.parts : lifted.parts.filter((p) => this.isDrawn(p, key)))), above: all.flatMap(({ lifted }) => lifted.above), joined: { right: new Set(all.flatMap(({ lifted }) => [...lifted.joined.right])), far: new Set(all.flatMap(({ lifted }) => [...lifted.joined.far])) }, below: new Set(all.flatMap(({ lifted }) => [...lifted.below])), beside: { right: closest(all.map(({ lifted }) => lifted.beside.right)), far: closest(all.map(({ lifted }) => lifted.beside.far)) }, level: { right: new Set(all.flatMap(({ lifted }) => [...lifted.level.right])), far: new Set(all.flatMap(({ lifted }) => [...lifted.level.far])) }, arms: all[0]!.lifted.arms, mouths: all.flatMap(({ key, lifted }) => lifted.mouths.filter(({ mouth: { way, atStart } }) => this.isDrawn({ way, at: atStart ? 0 : way.x.length - 1 }, key))) };
  }

  /** The surfaces of all other roads beside a piece, with their heights, as they are drawn. Only tests need it. */
  surfacesOf(piece: number): { way: Strand; at: number; from: number; to: number }[] {
    return this.tilesOf(piece).flatMap((key) => {
      const raised = new Map<Strand, Map<number, Raised>>();
      for (const part of this.liftIn(key, piece).parts) { if (!raised.has(part.way)) raised.set(part.way, new Map()); raised.get(part.way)!.set(part.at, part); }
      return this.netOf(key).ways.flatMap((way) => way.x.slice(1).flatMap((_, at) => {
        if (way.sample[at]! < 0 || Math.floor(way.sample[at]! / pieceLength) !== piece || !this.isDrawn({ way, at }, key) || way.hidden[at]) return [];
        const part = raised.get(way)?.get(at);
        if (part) return !this.road.fitting(part) ? [] : [{ way, at, from: part.from, to: part.to }];
        return [{ way, at, from: this.surface.heightAt(way.x[at]!, way.z[at]!), to: this.surface.heightAt(way.x[at + 1]!, way.z[at + 1]!) }];
      }));
    });
  }

  /** The height of the land, without any road on it. Only tests need it. */
  landAt(x: number, z: number): number {
    return this.surface.heightAt(x, z);
  }

  /** Where another road beside a piece just stops, without a junction, a house or a yard. Only tests need it. */
  looseEndsOf(piece: number): { way: Strand; at: number; long: number }[] {
    return this.tilesOf(piece).flatMap((key) => {
      const net = this.netOf(key);
      const high = new Map<Strand, Map<number, number>>();
      for (const { parts } of this.liftAll(key).values()) for (const { way, at, from } of parts) high.set(way, (high.get(way) ?? new Map()).set(at, from));
      const heightAt = (n: number, i: number) => { const way = net.ways[n]!; return high.get(way)?.get(i) ?? high.get(way)?.get(i - 1) ?? this.surface.heightAt(way.x[i]!, way.z[i]!); };
      return net.ways.flatMap((way, n) => runsSeen(way).flatMap(([from, to]) => ([[from, 1], [to, -1]] as const)
        .filter(([at, side]) => way.sample[at]! >= 0 && Math.floor(way.sample[at]! / pieceLength) === piece && this.isDrawn({ way, at }, key) && isLoose(net, this.road, heightAt, n, at, side))
        .map(([at]) => ({ way, at, long: way.along[to]! - way.along[from]! }))));
    });
  }

  private keysIn(box: Box): string[] {
    const { left, top, size } = this.path.frame;
    const keys: string[] = [];
    for (let x = Math.floor(box[0] / size); x <= Math.floor(box[2] / size); x++) for (let y = Math.floor(box[1] / size); y <= Math.floor(box[3] / size); y++) keys.push(`${left + x} ${top + y}`);
    return keys;
  }

  /** A tile as the map has it. */
  private plainOf(key: string): Promise<Land> {
    let land = this.plain.get(key);
    if (!land) {
      const [x, y] = key.split(' ').map(Number) as [number, number];
      this.plain.set(key, land = this.load(x, y));
      for (const old of [...this.plain.keys()].slice(0, -mostTiles)) this.plain.delete(old);
    }
    return land;
  }

  /** A tile with room for the roundabouts on the way. They are found before anything else is made of it, because the way changes with them. */
  private async withRings(key: string): Promise<Land> {
    const box = this.boxOfTile(key);
    // A ring can lie on the edge of two tiles, or close to it.
    const wide: Box = [box[0] - ringMore, box[1] - ringMore, box[2] + ringMore, box[3] + ringMore];
    const { x: px, z: pz } = this.path;
    await this.extend([box[0] - endMore, box[1] - endMore, box[2] + endMore, box[3] + endMore]);
    const samples = this.near.within(wide, 0);
    const isClose = (b: Box) => samples.some((i) => px[i]! > b[0] - ringMore && px[i]! < b[2] + ringMore && pz[i]! > b[1] - ringMore && pz[i]! < b[3] + ringMore);
    const keys = this.keysIn(wide).filter((k) => k === key || isClose(this.boxOfTile(k)));
    const lands = await Promise.all(keys.map((k) => (k === key ? this.plainOf(k) : this.plainOf(k).catch(() => nothing))));
    if (samples.length) {
      const everywhere: Box = [-Infinity, -Infinity, Infinity, Infinity];
      const lines = lands.flatMap((land, i) => land.lines.filter((l) => this.near.within(l.box, 60).length > 0).flatMap((line) => cutAtTile(line, this.boxOfTile(keys[i]!), everywhere)));
      for (const circle of findRings(lines)) {
        if (circle.x < wide[0] || circle.x > wide[2] || circle.z < wide[1] || circle.z > wide[3] || this.rings.some((r) => Math.hypot(r.x - circle.x, r.z - circle.z) < r.reach + 20)) continue;
        this.addRing(circle);
      }
    }
    return withRings(lands[keys.indexOf(key)]!, this.rings, boxOf);
  }

  private addRing(circle: Circle): void {
    const { path } = this;
    const trial: Path = { ...path, x: path.x.slice(), z: path.z.slice() };
    const ring = goAround(trial, circle);
    // Two rings cannot share a part of the way.
    if (!ring || this.rings.some((r) => ring.from <= r.to && ring.to >= r.from)) return;
    this.rings.push(ring);
    this.change({ from: ring.from, x: trial.x.slice(ring.from, ring.to + 1), z: trial.z.slice(ring.from, ring.to + 1), ring });
  }

  private change(change: Change): void {
    const { from, x, z } = change;
    this.near.move(from, from + x.length - 1, () => {
      this.path.x.set(x, from);
      this.path.z.set(z, from);
    });
    this.onWay(change);
  }

  /** Lets the road go on along the streets of the map where the truck begins and ends. */
  private async extend(box: Box): Promise<void> {
    const { path } = this;
    await Promise.all(([[path.first, false], [path.last, true]] as const).map(async ([at, isEnd]) => {
      const [x, z] = [path.x[at]!, path.z[at]!];
      if (x < box[0] || x > box[2] || z < box[1] || z > box[3]) return;
      await (this.ends[isEnd ? 1 : 0] ??= (async () => {
        const more = seenMore * step + 20;
        const around: Box = [x - more, z - more, x + more, z + more];
        const lands = await Promise.all(this.keysIn(around).map((k) => this.plainOf(k).then((land) => land.lines.flatMap((line) => cutAtTile(line, this.boxOfTile(k), around)), () => [])));
        const change = alongStreets(path, lands.flat(), isEnd);
        if (change) this.change(change);
      })());
    }));
  }

  private async ready(box: Box): Promise<void> {
    await Promise.all(this.keysIn(box).map((key) => {
      let tile = this.tiles.get(key);
      if (!tile) {
        const [x, y] = key.split(' ').map(Number) as [number, number];
        const { left, top, size } = this.path.frame;
        const [x0, z0] = [(x - left) * size, (y - top) * size];
        // A river is as long as its tile, so all heights of the tile have to be there.
        const heights = this.relief?.ready(this.cornersOf([x0 - 150, z0 - 150, x0 + size + 150, z0 + size + 150]));
        tile = this.withRings(key).catch(() => {
          this.tiles.delete(key); // the next piece tries again
          this.plain.delete(key);
          return nothing;
        }).then(async (land) => {
          await heights;
          this.lands.set(key, land);
          this.road.landCame();
          return land;
        });
      }
      // The one that was used last is the last one to go.
      this.tiles.delete(key);
      this.tiles.set(key, tile);
      return tile;
    }));
    for (const key of [...this.tiles.keys()].slice(0, -mostTiles)) {
      this.tiles.delete(key);
      this.lands.delete(key);
    }
  }
}

/** The parts of a line that are in its own tile. The map draws each line a little over the edge, and there it would be twice. */
export function cutAtTile(line: Line, [left, top, right, bottom]: Box, wide: Box): NetLine[] {
  const { points, box } = line;
  if (box[0] > wide[2] || box[2] < wide[0] || box[1] > wide[3] || box[3] < wide[1]) return [];
  if (box[0] >= left && box[1] >= top && box[2] <= right && box[3] <= bottom) return [line];
  const parts: Points[] = [];
  let now: Points | null = null;
  for (let i = 2; i < points.length; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    let [from, to] = [0, 1];
    for (const [start, way, low, high] of [[ax, bx - ax, left, right], [az, bz - az, top, bottom]] as const) {
      if (Math.abs(way) < 1e-9) {
        if (start < low || start > high) to = -1;
        continue;
      }
      const [a, b] = [(low - start) / way, (high - start) / way];
      from = Math.max(from, Math.min(a, b));
      to = Math.min(to, Math.max(a, b));
    }
    if (to <= from) {
      now = null;
      continue;
    }
    if (!now || from > 0) parts.push(now = [ax + (bx - ax) * from, az + (bz - az) * from]);
    now.push(ax + (bx - ax) * to, az + (bz - az) * to);
    if (to < 1) now = null;
  }
  return parts.map((part) => ({ ...line, points: part, box: boxOf(part), whole: line }));
}
