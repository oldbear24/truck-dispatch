import type { Path } from './path';
import { besideWay, type MeshBuilder, type Near, type Tone } from './pieces';
import { naturalAt, type Relief } from './relief';
import { type Area, type Box, isInside, type Land, type Line, type Points } from './tiles';

// The surface of the land in metres on the screen: triangles that are small near the road and large everywhere else. Whatever lies on
// it is cut along the edges of these triangles, so that it lies exactly on them.

/** What the road tells the land under it. */
export interface Bed {
  /** Height of the land under a sample of the road. */
  groundAt: (sample: number) => number;
  isBridge: (sample: number) => boolean;
  isTunnel: (sample: number) => boolean;
  /** Where the asphalt ends on the left, which is below 0, and on the right. */
  edgesAt: (sample: number) => { far: number; right: number };
  /** Whether the land has a hole here, because a tunnel begins. */
  isOpen: (sample: number, side: number) => boolean;
  /** At the mouth of a tunnel, no land can be higher than this. Further inside, there is none at all, which is null. */
  lidAt: (sample: number) => number | null;
}

/** Large triangles along each side of a square, see `squares` in land.ts. Each of them is as wide as `large` of the smallest steps. */
const blocks = 4;
const large = 9;
/** The same for the small triangles beside the road, and for the tiny ones between two arms of a road that climbs in bends. */
const small = 3;
const tiny = 1;
/** So close to a place, in metres, two parts of the way with different heights need tiny triangles. */
const armsReach = 34;
/** The land under and beside the road is as high as told by the road: this far to the right and to the left. */
const flat = { right: 26, left: 44 };
/** Around water, the land is flat for so many metres, and goes up to its own height within so many more. */
const [shore, shoreSlope] = [24, 60];
/** So far from the road, a shore has small triangles, too. */
const shoresSeen = 170;
/** A river that falls more than this for each metre is left out. */
const steepRiver = 0.12;
/** Beside it, small triangles go this far. */
const fineReach = 50;
const smooth = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

const mostKnown = 60_000;

/** The rivers and the larger waters in a tile. One asks for them for each point of the land, so they are looked for only once. */
const watersOf = (land: Land): { rivers: Line[]; lakes: Area[] } => {
  let found = known.get(land);
  if (!found) known.set(land, found = { rivers: land.lines.filter(({ kind }) => kind === 'river'), lakes: land.areas.filter(({ ground, box }) => ground === 'water' && Math.max(box[2] - box[0], box[3] - box[1]) >= 14) });
  return found;
};
const known = new WeakMap<Land, { rivers: Line[]; lakes: Area[] }>();

export class Surface {
  private heights = new Map<number, number>();
  /** How many of the smallest steps the triangles in a block are wide. */
  private sizes = new Map<number, number>();
  private lids = new Map<number, number | null>();
  private rivers = new WeakMap<Line, Float64Array>();
  private lakes = new WeakMap<Area, number | null>();
  /** Metres of the smallest triangle. */
  private readonly unit: number;

  constructor(private path: Path, private near: Near, private relief: Relief | null, private bed: Bed, private landsAt: (box: Box) => Land[]) {
    this.unit = path.frame.size / 8 / blocks / large;
  }

  /** The land as it was before anybody built a road. */
  natural(x: number, z: number): number {
    return naturalAt(this.relief, this.path.frame, x, z);
  }

  /**
   * How high a river is at each point of its line. The heights are 500 metres apart, so a narrow valley is not as deep in them as it
   * is, and a river would go up and down. It gets the lowest land beside it, and only ever runs down.
   */
  private levelsOf(line: Line): Float64Array {
    let levels = this.rivers.get(line);
    if (levels) return levels;
    const { points } = line;
    const beside = [0, 50, 100].flatMap((far) => (far ? [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.cos((k * Math.PI) / 4) * far, Math.sin((k * Math.PI) / 4) * far] as const) : [[0, 0] as const]));
    const low = Float64Array.from({ length: points.length / 2 }, (_, i) => Math.min(...beside.map(([dx, dz]) => this.natural(points[i * 2]! + dx, points[i * 2 + 1]! + dz))));
    levels = runningDown(low, Float64Array.from(low, (_, i) => this.lowestRoadAt(points[i * 2]!, points[i * 2 + 1]!)));
    this.rivers.set(line, levels);
    return levels;
  }

  /** Water beside the road is never higher than it. */
  private lowestRoadAt(x: number, z: number): number {
    return this.near.within([x, z, x, z], 45).reduce((low, i) => (i % 3 || this.bed.isTunnel(i) ? low : Math.min(low, this.bed.groundAt(i) - 0.4)), Infinity);
  }

  /** How high the river of a line is at each of its points, and whether a part of it falls like a waterfall, which one would see as a blue ribbon on a hill. */
  isTooSteep(line: Line, i: number): boolean {
    const levels = this.levelsOf(line);
    const { points } = line;
    return Math.abs(levels[i + 1]! - levels[i]!) > steepRiver * Math.hypot(points[i * 2 + 2]! - points[i * 2]!, points[i * 2 + 3]! - points[i * 2 + 1]!);
  }

  /** The level of a lake: that of its lowest shore, or null for a river that is drawn as an area. The river of its line goes down in it. */
  private lakeOf(area: Area, lines: readonly Line[]): number | null {
    let level = this.lakes.get(area);
    if (level === undefined) {
      const [ring] = area.rings;
      const isRiver = lines.some(({ kind, points }) => { if (kind !== 'river') return false; for (let i = 0; i < points.length; i += 2) if (isInside(area.rings, points[i]!, points[i + 1]!)) return true; return false; });
      level = isRiver || !ring ? null : ring.reduce((low, _, i) => (i % 2 ? low : Math.min(low, this.natural(ring[i]!, ring[i + 1]!), this.lowestRoadAt(ring[i]!, ring[i + 1]!))), Infinity);
      this.lakes.set(area, level);
    }
    return level;
  }

  /** The water beside a place: its level, and how many metres it is away. */
  private waterAt(x: number, z: number): { level: number; away: number } | null {
    const reach = shore + shoreSlope;
    const box: Box = [x - reach, z - reach, x + reach, z + reach];
    const touches = (b: Box) => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1];
    const waters = this.landsAt(box).map(watersOf);
    const lines = waters.length === 1 ? waters[0]!.rivers : waters.flatMap(({ rivers }) => rivers);
    // All rivers close by count, or there would be a step where one goes on in the next tile of the map.
    let [sum, weights, away] = [0, 0, Infinity];
    for (const line of lines) {
      const { points, box: b } = line;
      if (line.isTunnel || !touches(b)) continue;
      let [best, level] = [reach, 0];
      for (let i = 2; i < points.length; i += 2) {
        const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
        if (d >= best) continue;
        const levels = this.levelsOf(line);
        [best, level] = [d, levels[i / 2 - 1]! + (levels[i / 2]! - levels[i / 2 - 1]!) * t];
      }
      if (best >= reach) continue;
      const weight = 1 / (best + 3) ** 3;
      [sum, weights, away] = [sum + level * weight, weights + weight, Math.min(away, Math.max(0, best - 3.5))];
    }
    let found = weights ? { level: sum / weights, away } : null;
    for (const { lakes } of waters) for (const area of lakes) {
      if (!touches(area.box)) continue;
      const far = isInside(area.rings, x, z) ? 0 : awayFrom(area.rings, x, z);
      if (far >= reach) continue;
      const level = this.lakeOf(area, lines);
      if (level === null) {
        if (found) found.away = Math.min(found.away, far);
      } else if (!found || far < found.away || (far === found.away && level < found.level)) found = { level, away: far };
    }
    return found;
  }

  /** How high the land is where triangles meet, with the bed of the road in it. */
  private corner(x: number, z: number): number {
    const land = this.natural(x, z);
    const water = this.relief ? this.waterAt(x, z) : null;
    // The land comes down to a lake, and a river has a small flat valley.
    const own = water ? water.level - (water.away > 0 ? 0 : 0.1) + (land - water.level) * smooth((water.away - shore) / shoreSlope) : land;
    const samples = this.near.within([x, z, x, z], 130);
    if (!samples.length) return own;
    const beside = besideWay(this.path, samples, x, z);
    const { at, other } = this.armsAt(samples, x, z);
    let ground = this.bed.groundAt(at);
    let most = Infinity;
    if (other >= 0) {
      // Between two arms of the road, the land goes evenly from one to the other. Where there is no room for that, it stays low, and the
      // upper arm stands on a wall.
      const second = this.bed.groundAt(other);
      const out = (i: number) => { const side = besideWay(this.path, [i], x, z); const { far, right } = this.bed.edgesAt(i); return Math.max(0, side - right, far - side); };
      const [a, b] = [out(at) - 1.4 * this.unit, out(other) - 1.4 * this.unit];
      // No hill rises between them, which would hide the road.
      most = Math.max(ground, second) + 0.45 * Math.max(0, Math.min(a, b));
      if (a < 0 && b < 0) ground = Math.min(ground, second);
      else ground += (second - ground) * (Math.max(0, a) / (Math.max(0, a) + Math.max(0, b)));
    }
    if (water && water.away < shore) {
      // Water goes on close to the road, and through below a bridge.
      const { far, right } = this.bed.edgesAt(at);
      const out = Math.max(0, beside - right, far - beside) - 1.4 * this.unit;
      // On the side of a hill, a bridge can lie lower than the land. Then the land makes room for it.
      if (this.bed.isBridge(at)) return Math.min(own, Math.max(ground, own - 3), ground + 4 + 0.8 * Math.max(0, out));
      return ground + (own - ground) * smooth(out / 14);
    }
    const far = beside > 0 ? beside - flat.right : -beside - flat.left;
    return Math.min(most, ground + (own - ground) * smooth(far / Math.min(95, 26 + 2 * Math.abs(own - ground))));
  }

  /** The closest sample to a place, and the closest one of another part of the way beside it, or -1. */
  private armsAt(samples: readonly number[], x: number, z: number): { at: number; other: number } {
    const { x: px, z: pz } = this.path;
    const nearest = (isWanted: (i: number) => boolean): [number, number] => {
      let [best, at] = [Infinity, -1];
      for (const i of samples) {
        if (!isWanted(i)) continue;
        const d = (px[i]! - x) ** 2 + (pz[i]! - z) ** 2;
        if (d < best) [best, at] = [d, i];
      }
      return [at, Math.sqrt(best)];
    };
    const [at] = nearest(() => true);
    const [other, otherAway] = nearest((i) => Math.abs(i - at) > 10);
    return { at, other: otherAway < armsReach * 2 ? other : -1 };
  }

  /** How wide the triangles in a block are, in the smallest steps. */
  private sizeOf(column: number, row: number): number {
    const key = column * 2 ** 24 + row;
    let size = this.sizes.get(key);
    if (size === undefined) {
      const long = this.unit * large;
      const box = [column * long, row * long, (column + 1) * long, (row + 1) * long] as const;
      const samples = this.near.within(box, fineReach);
      size = !samples.length ? (this.hasShore(box) ? small : large) : this.hasArms(this.near.within(box, armsReach)) ? tiny : small;
      this.sizes.set(key, size);
    }
    return size;
  }

  /** Whether there is water in a block or beside it, and not only water. */
  private hasShore([left, top, right, bottom]: readonly [number, number, number, number]): boolean {
    if (!this.relief || !this.near.within([left, top, right, bottom], shoresSeen).length) return false;
    const [x, z] = [(left + right) / 2, (top + bottom) / 2];
    const water = this.waterAt(x, z);
    if (!water || water.away > (right - left) * 0.75 + shore * 0.5) return false;
    return water.away > 0 || [[left, top], [right, top], [left, bottom], [right, bottom]].some(([a, b]) => (this.waterAt(a!, b!)?.away ?? 99) > 0);
  }

  /** Whether two parts of the way come close to each other at different heights. */
  private hasArms(samples: readonly number[]): boolean {
    const { x, z } = this.path;
    const some = samples.toSorted((a, b) => a - b).filter((_, n) => n % 2 === 0);
    return some.some((i, n) => some.slice(n + 1).some((k) => k - i > 10 && Math.hypot(x[k]! - x[i]!, z[k]! - z[i]!) < armsReach && Math.abs(this.bed.groundAt(i) - this.bed.groundAt(k)) > 0.8));
  }

  /** The height where triangles can meet. On the edge to larger triangles it lies on that edge, so that there is no gap. */
  private at(i: number, k: number): number {
    const key = i * 2 ** 24 + k;
    const known = this.heights.get(key);
    if (known !== undefined) return known;
    const [a, b] = [Math.floor(i / large), Math.floor(k / large)];
    const [onX, onZ] = [i % large === 0, k % large === 0];
    let height: number;
    const wide = onX && !onZ ? Math.max(this.sizeOf(a, b), this.sizeOf(a - 1, b)) : onZ && !onX ? Math.max(this.sizeOf(a, b), this.sizeOf(a, b - 1)) : 1;
    if (onX && k % wide) {
      const from = Math.floor(k / wide) * wide;
      height = this.at(i, from) + ((this.at(i, from + wide) - this.at(i, from)) * (k - from)) / wide;
    } else if (onZ && i % wide) {
      const from = Math.floor(i / wide) * wide;
      height = this.at(from, k) + ((this.at(from + wide, k) - this.at(from, k)) * (i - from)) / wide;
    } else height = this.corner(i * this.unit, k * this.unit);
    if (this.heights.size > mostKnown) this.heights.clear();
    this.heights.set(key, height);
    return height;
  }

  /** The cell around a place: its corner in the smallest steps, and how many of them it is wide. */
  private cellAt(x: number, z: number): [i: number, k: number, size: number] {
    const [i, k] = [Math.floor(x / this.unit), Math.floor(z / this.unit)];
    const size = this.sizeOf(Math.floor(i / large), Math.floor(k / large));
    return [Math.floor(i / size) * size, Math.floor(k / size) * size, size];
  }

  /** Where a tunnel begins, there is no land above the road. */
  private isHole(i: number, k: number, size: number): boolean {
    return this.lidOf(i, k, size) === null;
  }

  /** How high the land in a cell can be. A cell at the mouth of a tunnel goes on in front of it, where one sees the ground, so it is only pressed down. */
  private lidOf(i: number, k: number, size: number): number | null {
    if (size === large) return Infinity;
    const key = i * 2 ** 24 + k;
    let lid = this.lids.get(key);
    if (lid === undefined) {
      const [x, z] = [(i + size / 2) * this.unit, (k + size / 2) * this.unit];
      const samples = this.near.within([x, z, x, z], 60);
      const { x: px, z: pz } = this.path;
      const at = samples.reduce((best, s) => (best < 0 || (px[s]! - x) ** 2 + (pz[s]! - z) ** 2 < (px[best]! - x) ** 2 + (pz[best]! - z) ** 2 ? s : best), -1);
      lid = at >= 0 && this.bed.isOpen(at, besideWay(this.path, samples, x, z)) ? this.bed.lidAt(at) : Infinity;
      this.lids.set(key, lid);
    }
    return lid;
  }

  private cornersOf(i: number, k: number, size: number): [number, number, number, number] {
    const lid = this.lidOf(i, k, size) ?? Infinity;
    return [Math.min(lid, this.at(i, k)), Math.min(lid, this.at(i + size, k)), Math.min(lid, this.at(i + size, k + size)), Math.min(lid, this.at(i, k + size))];
  }

  /** The height of the surface at a place. */
  heightAt(x: number, z: number): number {
    return this.planeOf(...this.cellAt(x, z))(x, z);
  }

  /** A cell has two triangles, on both sides of the line from its first corner to the opposite one. */
  private planeOf(i: number, k: number, size: number): (x: number, z: number) => number {
    const [a, b, c, d] = this.cornersOf(i, k, size);
    const [x0, z0, long] = [i * this.unit, k * this.unit, size * this.unit];
    return (x, z) => {
      const [u, v] = [(x - x0) / long, (z - z0) / long];
      return u > v ? a + (b - a) * u + (c - b) * v : a + (c - d) * u + (d - a) * v;
    };
  }

  /** All cells that a box touches. */
  private forEachCell(box: Box, see: (i: number, k: number, size: number) => void): void {
    const block = this.unit * large;
    for (let a = Math.floor(box[0] / block + 1e-6); a * block < box[2] - 1e-3; a++) {
      for (let b = Math.floor(box[1] / block + 1e-6); b * block < box[3] - 1e-3; b++) {
        const size = this.sizeOf(a, b);
        const long = this.unit * size;
        for (let i = a * large; i < (a + 1) * large; i += size) {
          for (let k = b * large; k < (b + 1) * large; k += size) {
            const [x, z] = [i * this.unit, k * this.unit];
            if (size === large || (x < box[2] && x + long > box[0] && z < box[3] && z + long > box[1])) see(i, k, size);
          }
        }
      }
    }
  }

  /** The bare land in a box whose edges are edges of cells. */
  lay(mesh: MeshBuilder, box: Box, [x0, z0]: readonly [number, number], tone: Tone): void {
    this.forEachCell(box, (i, k, size) => {
      if (this.isHole(i, k, size)) return;
      const [x, z, long] = [i * this.unit - x0, k * this.unit - z0, size * this.unit];
      const [a, b, c, d] = this.cornersOf(i, k, size);
      mesh.add([x, a, z, x + long, b, z, x + long, c, z + long, x, d, z + long], [0, 2, 1, 0, 3, 2], tone);
    });
  }

  /** Lays triangles on the land. Each one is cut into the parts that lie on one triangle of the land. */
  drape(mesh: MeshBuilder, points: Points, triangles: readonly number[], [x0, z0]: readonly [number, number], tone: Tone): void {
    for (let t = 0; t < triangles.length; t += 3) {
      const shape: Points = [0, 1, 2].flatMap((n) => [points[triangles[t + n]! * 2]!, points[triangles[t + n]! * 2 + 1]!]);
      const box: Box = [Math.min(shape[0]!, shape[2]!, shape[4]!), Math.min(shape[1]!, shape[3]!, shape[5]!), Math.max(shape[0]!, shape[2]!, shape[4]!), Math.max(shape[1]!, shape[3]!, shape[5]!)];
      // Most of the land in the north is flat, and there is nothing to cut.
      let [low, high] = [Infinity, -Infinity];
      this.forEachCell(box, (i, k, size) => {
        for (const h of this.cornersOf(i, k, size)) [low, high] = [Math.min(low, h), Math.max(high, h)];
      });
      // A sliver on the edge of a cell touches none, and nobody would see it.
      if (high < low) continue;
      if (high - low < 0.005) {
        mesh.add([shape[0]! - x0, low, shape[1]! - z0, shape[2]! - x0, low, shape[3]! - z0, shape[4]! - x0, low, shape[5]! - z0], [0, 1, 2], tone);
        continue;
      }
      this.forEachCell(box, (i, k, size) => {
        if (this.isHole(i, k, size)) return;
        const [x, z, long] = [i * this.unit, k * this.unit, size * this.unit];
        let part = shape;
        if (box[0] < x) part = cut(part, 1, 0, -x);
        if (box[2] > x + long) part = cut(part, -1, 0, x + long);
        if (box[1] < z) part = cut(part, 0, 1, -z);
        if (box[3] > z + long) part = cut(part, 0, -1, z + long);
        if (part.length < 6) return;
        const heightAt = this.planeOf(i, k, size);
        // Where the road cuts through the bottom of a harbour, there is no water on the slope beside it.
        const [mx, mz] = [x + long / 2, z + long / 2];
        const now = tone === 'water' && size !== large && Math.abs(heightAt(mx, mz) - (this.waterAt(mx, mz)?.level ?? 0)) > 0.8 ? 'bank' : tone;
        const [a, b, c, d] = this.cornersOf(i, k, size);
        const isEven = Math.abs(a - b + c - d) < 0.01;
        for (const half of isEven ? [part] : [cut(part, 1, -1, z - x), cut(part, -1, 1, x - z)]) {
          if (half.length < 6) continue;
          const corners: number[] = [];
          for (let n = 0; n < half.length; n += 2) corners.push(half[n]! - x0, heightAt(half[n]!, half[n + 1]!), half[n + 1]! - z0);
          mesh.add(corners, Array.from({ length: half.length / 2 - 2 }, (_, n) => [0, n + 1, n + 2]).flat(), now);
        }
      });
    }
  }
}

/** The line that never rises on the way to its lower end, and stays as close as possible to the heights. Nowhere is it higher than `most`. */
export function runningDown(heights: Float64Array, most?: Float64Array): Float64Array {
  const isDown = heights[0]! >= heights.at(-1)!;
  const along = isDown ? heights.slice() : heights.toReversed();
  const [lowest, highest] = [along.slice(), along.slice()];
  for (let i = 1; i < along.length; i++) lowest[i] = Math.min(lowest[i]!, lowest[i - 1]!);
  for (let i = along.length - 2; i >= 0; i--) highest[i] = Math.max(highest[i]!, highest[i + 1]!);
  const level = lowest.map((v, i) => (v + highest[i]!) / 2);
  if (most) {
    const cap = isDown ? most : most.toReversed();
    for (let i = 0; i < level.length; i++) level[i] = Math.min(level[i]!, cap[i]!, i ? level[i - 1]! : Infinity);
  }
  return isDown ? level : level.toReversed();
}

/** Metres from a place to the nearest edge of some rings. */
function awayFrom(rings: readonly Points[], x: number, z: number): number {
  let best = Infinity;
  for (const ring of rings) for (let i = 0; i < ring.length; i += 2) {
    const k = (i + 2) % ring.length;
    const [ax, az, dx, dz] = [ring[i]!, ring[i + 1]!, ring[k]! - ring[i]!, ring[k + 1]! - ring[i + 1]!];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/** Keeps the side of a shape where a * x + b * z + c is above 0. */
function cut(points: Points, a: number, b: number, c: number): Points {
  const next: Points = [];
  for (let i = 0; i < points.length; i += 2) {
    const k = (i + 2) % points.length;
    const [x, z, qx, qz] = [points[i]!, points[i + 1]!, points[k]!, points[k + 1]!];
    const [p, q] = [a * x + b * z + c, a * qx + b * qz + c];
    if (p >= -1e-9) next.push(x, z);
    if (p > 1e-9 && q < -1e-9 || p < -1e-9 && q > 1e-9) {
      const t = p / (p - q);
      next.push(x + (qx - x) * t, z + (qz - z) * t);
    }
  }
  return next;
}
