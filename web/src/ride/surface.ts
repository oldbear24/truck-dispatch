import type { Path } from './path';
import { besideWay, type MeshBuilder, type Near, type Tone } from './pieces';
import { naturalAt, type Relief } from './relief';
import type { Box, Land, Line, Points } from './tiles';

// The surface of the land in metres on the screen: triangles that are small near the road and large everywhere else. Whatever lies on
// it is cut along the edges of these triangles, so that it lies exactly on them.

/** What the road tells the land under it. */
export interface Bed {
  /** Height of the land under a sample of the road. */
  groundAt: (sample: number) => number;
  /** Whether the land has a hole here, because a tunnel begins. */
  isOpen: (sample: number, side: number) => boolean;
  /** At the mouth of a tunnel, no land can be higher than this. Further inside, there is none at all, which is null. */
  lidAt: (sample: number) => number | null;
}

/** Large and small triangles along each side of a square, see `squares` in land.ts. */
const large = 4;
const small = 3;
/** The land under and beside the road is as high as told by the road: this far to the right and to the left. */
const flat = { right: 26, left: 44 };
/** Beside it, small triangles go this far. */
const fineReach = 50;
const smooth = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

const mostKnown = 60_000;

export class Surface {
  private heights = new Map<number, number>();
  private fine = new Map<number, boolean>();
  private lids = new Map<number, number | null>();
  private rivers = new WeakMap<Line, Float64Array>();
  /** Metres of a small triangle. */
  private readonly unit: number;

  constructor(private path: Path, private near: Near, private relief: Relief | null, private bed: Bed, private landsAt: (box: Box) => Land[]) {
    this.unit = path.frame.size / 8 / large / small;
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
    levels = runningDown(low);
    this.rivers.set(line, levels);
    return levels;
  }

  /** The land with its rivers and lakes, which do not lean to a side. */
  private withWater(x: number, z: number): number {
    const own = this.natural(x, z);
    if (!this.relief) return own;
    const reach = 90;
    const box: Box = [x - reach, z - reach, x + reach, z + reach];
    let [best, river] = [reach, own];
    let lake = Infinity;
    for (const { lines, areas } of this.landsAt(box)) {
      for (const line of lines) {
        const { kind, points, box: b } = line;
        if (kind !== 'river' || b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1]) continue;
        for (let i = 2; i < points.length; i += 2) {
          const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
          const [dx, dz] = [bx - ax, bz - az];
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
          if (d >= best) continue;
          const levels = this.levelsOf(line);
          [best, river] = [d, levels[i / 2 - 1]! + (levels[i / 2]! - levels[i / 2 - 1]!) * t];
        }
      }
      for (const { ground, box: b } of areas) {
        if (ground !== 'water' || b[2] - b[0] < 50 || b[3] - b[1] < 50 || b[2] - b[0] > 500 || b[3] - b[1] > 500) continue;
        const away = Math.max(b[0] - x, x - b[2], b[1] - z, z - b[3]);
        if (away > 50) continue;
        const level = this.natural((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
        lake = Math.min(lake, level + (own - level) * smooth(away / 50));
      }
    }
    if (lake < Infinity) return lake;
    if (best >= reach) return own;
    // A river lies a little lower than the land beside it.
    const level = Math.min(river, own) - 1.2;
    return level + (own - level) * smooth((best - 14) / (reach - 14));
  }

  /** How high the land is where triangles meet, with the bed of the road in it. */
  private corner(x: number, z: number): number {
    const own = this.withWater(x, z);
    const samples = this.near.within([x, z, x, z], 130);
    if (!samples.length) return own;
    const beside = besideWay(this.path, samples, x, z);
    const { x: px, z: pz } = this.path;
    let [best, at] = [Infinity, 0];
    for (const i of samples) {
      const d = (px[i]! - x) ** 2 + (pz[i]! - z) ** 2;
      if (d < best) [best, at] = [d, i];
    }
    const ground = this.bed.groundAt(at);
    const far = beside > 0 ? beside - flat.right : -beside - flat.left;
    return ground + (own - ground) * smooth(far / Math.min(95, 26 + 2 * Math.abs(own - ground)));
  }

  private isFine(column: number, row: number): boolean {
    const key = column * 2 ** 24 + row;
    let is = this.fine.get(key);
    if (is === undefined) {
      const size = this.unit * small;
      is = this.near.within([column * size, row * size, (column + 1) * size, (row + 1) * size], fineReach).length > 0;
      this.fine.set(key, is);
    }
    return is;
  }

  /** The height where small triangles can meet. On the edge to a large triangle it lies on that edge, so that there is no gap. */
  private at(i: number, k: number): number {
    const key = i * 2 ** 24 + k;
    const known = this.heights.get(key);
    if (known !== undefined) return known;
    const [a, b] = [Math.floor(i / small), Math.floor(k / small)];
    const [onX, onZ] = [i % small === 0, k % small === 0];
    let height: number;
    if (onX && !onZ && !(this.isFine(a, b) && this.isFine(a - 1, b))) {
      const t = k / small - b;
      height = this.at(i, b * small) * (1 - t) + this.at(i, (b + 1) * small) * t;
    } else if (onZ && !onX && !(this.isFine(a, b) && this.isFine(a, b - 1))) {
      const t = i / small - a;
      height = this.at(a * small, k) * (1 - t) + this.at((a + 1) * small, k) * t;
    } else height = this.corner(i * this.unit, k * this.unit);
    if (this.heights.size > mostKnown) this.heights.clear();
    this.heights.set(key, height);
    return height;
  }

  /** The cell around a place: its corner in small steps, and how many of them it is wide. */
  private cellAt(x: number, z: number): [i: number, k: number, size: number] {
    const [i, k] = [Math.floor(x / this.unit), Math.floor(z / this.unit)];
    const [a, b] = [Math.floor(i / small), Math.floor(k / small)];
    return this.isFine(a, b) ? [i, k, 1] : [a * small, b * small, small];
  }

  /** Where a tunnel begins, there is no land above the road. */
  private isHole(i: number, k: number, size: number): boolean {
    return this.lidOf(i, k, size) === null;
  }

  /** How high the land in a cell can be. A cell at the mouth of a tunnel goes on in front of it, where one sees the ground, so it is only pressed down. */
  private lidOf(i: number, k: number, size: number): number | null {
    if (size !== 1) return Infinity;
    const key = i * 2 ** 24 + k;
    let lid = this.lids.get(key);
    if (lid === undefined) {
      const [x, z] = [(i + 0.5) * this.unit, (k + 0.5) * this.unit];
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
    const block = this.unit * small;
    for (let a = Math.floor(box[0] / block + 1e-6); a * block < box[2] - 1e-3; a++) {
      for (let b = Math.floor(box[1] / block + 1e-6); b * block < box[3] - 1e-3; b++) {
        if (!this.isFine(a, b)) {
          see(a * small, b * small, small);
          continue;
        }
        for (let i = 0; i < small; i++) {
          for (let k = 0; k < small; k++) {
            const [x, z] = [(a * small + i) * this.unit, (b * small + k) * this.unit];
            if (x < box[2] && x + this.unit > box[0] && z < box[3] && z + this.unit > box[1]) see(a * small + i, b * small + k, 1);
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
        const now = tone === 'water' && size === 1 && Math.abs(heightAt(mx, mz) - this.withWater(mx, mz)) > 1.5 ? 'bank' : tone;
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

/** The line that never rises on the way to its lower end, and stays as close as possible to the heights. */
export function runningDown(heights: Float64Array): Float64Array {
  const isDown = heights[0]! >= heights.at(-1)!;
  const along = isDown ? heights.slice() : heights.toReversed();
  const [lowest, highest] = [along.slice(), along.slice()];
  for (let i = 1; i < along.length; i++) lowest[i] = Math.min(lowest[i]!, lowest[i - 1]!);
  for (let i = along.length - 2; i >= 0; i--) highest[i] = Math.max(highest[i]!, highest[i + 1]!);
  const level = lowest.map((v, i) => (v + highest[i]!) / 2);
  return isDown ? level : level.toReversed();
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
