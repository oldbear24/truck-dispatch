import { free } from './land';
import { chance, type Path, spotAt } from './path';
import { type Mesh, MeshBuilder, type Things, ThingsBuilder, type Tone } from './pieces';
import { hasSign, rowsAt, type Sign, type Stage } from './signs';
import { type Box, type Country, isInside, type Land, type LineKind } from './tiles';

// The road of the truck in pieces of some samples: its lanes, lines and rails, the bridges, and what stands right beside it. The map
// tells which kind of road it is. All widths are real ones, measured from the lane of the truck. Faces are seen from both sides.

/** Samples in one piece of the road. */
export const pieceLength = 25;

export type RoadKind = 'motorway' | 'dual' | 'road' | 'street' | 'ramp';

/** Edges from the left to the right: of the other half, of the green strip in the middle, and of the own half. */
interface Profile { far: number; middle: number; left: number; right: number; /** Between two lanes. */ lane: number }
const profiles: Record<RoadKind, Profile> = {
  motorway: { far: -20.4, middle: -9.3, left: -6.3, right: 4.6, lane: -1.88 },
  dual: { far: -18, middle: -8.6, left: -6.2, right: 2.6, lane: -1.88 },
  road: { far: -5.7, middle: -5.7, left: -5.7, right: 2.3, lane: -1.8 },
  street: { far: -5.1, middle: -5.1, left: -5.1, right: 2.1, lane: -1.7 },
  ramp: { far: -2.9, middle: -2.9, left: -2.9, right: 3, lane: -2.9 },
};
const isWide = (kind: RoadKind) => kind === 'motorway' || kind === 'dual';

/** What the map says about one sample. */
interface Known { kind: RoadKind | null; isBridge: boolean; isWater: boolean; isTown: boolean; ref?: string; country?: Country }

/** A road or a railway that crosses above the truck. */
export interface Crossing { at: number; x: number; z: number; dx: number; dz: number; width: number }

export interface RoadPiece {
  /** The first sample. The piece also has the first one of the next piece. */
  from: number;
  x: number;
  z: number;
  mesh: Mesh;
  things: Things;
  /** Height of the road above the land at each sample. */
  heights: Float32Array;
  kind: RoadKind;
  ref?: string;
  country?: Country;
  signs: Sign[];
}

const [bridgeHigh, rampLong] = [4.2, 26]; // metres, samples
/** The lower side of a bridge above the road. The camera behind the truck has to fit under it, too. */
const above = 7;
const carRoads: ReadonlySet<LineKind> = new Set(['motorway', 'dual', 'road', 'street', 'ramp']);
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The value that is there most often. */
function mostOf<T>(all: readonly T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const v of all) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Tells about the road wherever the land is known. */
export class Road {
  private known = new Map<number, Known[]>();
  private crossed = new Map<number, Crossing[]>();

  /** `landsAt` gives the land around a box, which has to be loaded already. */
  constructor(private path: Path, private stages: readonly Stage[], private landsAt: (box: Box) => Land[]) {}

  get pieces(): number {
    return Math.ceil((this.path.count - 1) / pieceLength);
  }

  /** The box around some samples, in metres. */
  boxOf(from: number, to: number, more: number): Box {
    const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = Math.max(0, from); i <= Math.min(this.path.count - 1, to); i++) {
      const [x, z] = [this.path.x[i]!, this.path.z[i]!];
      box.splice(0, 4, Math.min(box[0], x), Math.min(box[1], z), Math.max(box[2], x), Math.max(box[3], z));
    }
    return [box[0] - more, box[1] - more, box[2] + more, box[3] + more];
  }

  private look(piece: number): Known[] {
    let all = this.known.get(piece);
    if (all) return all;
    const from = piece * pieceLength;
    const box = this.boxOf(from, from + pieceLength, 16);
    const lands = this.landsAt(box);
    const isNear = (b: Box) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3];
    const parts = lands.flatMap((land) => land.lines.filter((l) => (carRoads.has(l.kind) || l.kind === 'river') && isNear(l.box)).flatMap((line) =>
      Array.from({ length: line.points.length / 2 - 1 }, (_, i) => ({ line, ax: line.points[i * 2]!, az: line.points[i * 2 + 1]!, bx: line.points[i * 2 + 2]!, bz: line.points[i * 2 + 3]! }))
        .filter((p) => isNear([Math.min(p.ax, p.bx), Math.min(p.az, p.bz), Math.max(p.ax, p.bx), Math.max(p.az, p.bz)]))));
    const areas = lands.flatMap((land) => land.areas.filter((a) => (a.ground === 'water' || a.ground === 'town') && isNear(a.box)));
    all = Array.from({ length: pieceLength }, (_, k): Known => {
      const { x, z, dx, dz } = spotAt(this.path, from + k);
      let best = 15;
      let found: (typeof parts)[number]['line'] | undefined;
      let isWater = areas.some((a) => a.ground === 'water' && isInside(a.rings, x, z));
      for (const { line, ax, az, bx, bz } of parts) {
        const [lx, lz] = [bx - ax, bz - az];
        const long = Math.hypot(lx, lz) || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * lx + (z - az) * lz) / (long * long)));
        const far = Math.hypot(ax + lx * t - x, az + lz * t - z);
        if (line.kind === 'river') isWater ||= far < 5;
        else {
          const cost = far + 14 * Math.abs((lx * dz - lz * dx) / long);
          if (cost < best) [best, found] = [cost, line];
        }
      }
      return {
        kind: found ? (found.kind as RoadKind) : null, isBridge: found?.isBridge ?? false, isWater, isTown: areas.some((a) => a.ground === 'town' && isInside(a.rings, x, z)),
        ...(found?.ref && { ref: found.ref }), ...(found?.country && { country: found.country }),
      };
    });
    this.known.set(piece, all);
    return all;
  }

  private at(i: number): Known {
    const k = Math.max(0, Math.min(this.path.count - 1, i));
    return this.look(Math.floor(k / pieceLength))[k % pieceLength]!;
  }

  /** The kind that most samples around this one have, because the map has short gaps and mistakes. */
  kindAt(i: number): RoadKind {
    const votes = new Map<RoadKind, number>();
    for (let k = -5; k <= 5; k++) {
      const { kind } = this.at(i + k);
      if (kind) votes.set(kind, (votes.get(kind) ?? 0) + 1);
    }
    return [...votes].reduce<[RoadKind, number]>((best, vote) => (vote[1] > best[1] ? vote : best), ['street', 0])[0];
  }

  /** Whether the road leaves the ground here. Small bridges over a path are left out. */
  isBridge(i: number): boolean {
    let count = 0;
    for (let k = -2; k <= 2; k++) {
      const { isBridge, isWater } = this.at(i + k);
      if (isWater) return true;
      if (isBridge) count++;
    }
    return count >= 4;
  }

  heightAt(i: number): number {
    let best = 0;
    for (let k = 0; k < rampLong && best === 0; k++) if (this.isBridge(i - k) || this.isBridge(i + k)) best = smooth(1 - k / rampLong);
    return best * bridgeHigh;
  }

  /** The edges at a sample. Where the kind changes, one profile turns into the other. */
  private profileAt(i: number): Profile {
    const reach = 5;
    const sum: Profile = { far: 0, middle: 0, left: 0, right: 0, lane: 0 };
    for (let k = -reach; k <= reach; k++) {
      const profile = profiles[this.kindAt(i + k)];
      for (const edge of Object.keys(sum) as (keyof Profile)[]) sum[edge] += profile[edge] / (2 * reach + 1);
    }
    return sum;
  }

  /** Where other roads cross above this piece. */
  crossingsIn(piece: number): Crossing[] {
    let all = this.crossed.get(piece);
    if (all) return all;
    all = [];
    const { path } = this;
    const from = piece * pieceLength;
    const to = Math.min(path.count - 1, from + pieceLength);
    const box = this.boxOf(from, to, 1);
    for (const line of this.landsAt(box).flatMap((land) => land.lines)) {
      const width = line.kind === 'motorway' || line.kind === 'dual' ? 12 : line.kind === 'road' ? 9 : line.kind === 'street' || line.kind === 'rail' ? 6.5 : 0;
      if (!line.isBridge || !width || line.box[0] > box[2] || line.box[2] < box[0] || line.box[1] > box[3] || line.box[3] < box[1]) continue;
      for (let k = 2; k < line.points.length; k += 2) {
        const [ax, az, bx, bz] = [line.points[k - 2]!, line.points[k - 1]!, line.points[k]!, line.points[k + 1]!];
        for (let i = from; i < to; i++) {
          const [px, pz, qx, qz] = [path.x[i]!, path.z[i]!, path.x[i + 1]!, path.z[i + 1]!];
          const cross = (qx - px) * (bz - az) - (qz - pz) * (bx - ax);
          const [t, u] = [((ax - px) * (bz - az) - (az - pz) * (bx - ax)) / cross, ((ax - px) * (qz - pz) - (az - pz) * (qx - px)) / cross];
          const long = Math.hypot(bx - ax, bz - az);
          if (!(t >= 0 && t < 1 && u >= 0 && u <= 1) || Math.abs(cross) < 0.55 * long * Math.hypot(qx - px, qz - pz)) continue;
          all.push({ at: i, x: px + (qx - px) * t, z: pz + (qz - pz) * t, dx: (bx - ax) / long, dz: (bz - az) / long, width });
        }
      }
    }
    // Both halves of a wide road are one bridge here, and none stands where the truck itself is on one.
    all = all.sort((a, b) => a.at - b.at).filter((c, i, list) => (i === 0 || c.at - list[i - 1]!.at > 9) && this.heightAt(c.at) < 0.5);
    this.crossed.set(piece, all);
    return all;
  }

  /** The country that most samples of a piece belong to. Some roads do not tell. */
  private countryOf(piece: number): Country | undefined {
    for (let p = piece; p >= Math.max(0, piece - 12); p--) {
      if (p !== piece && !this.known.has(p)) return undefined;
      const votes = this.look(p).flatMap(({ country }) => country ?? []);
      if (votes.length > pieceLength / 3) return mostOf(votes);
    }
    return undefined;
  }

  create(piece: number): RoadPiece {
    const { path } = this;
    const from = piece * pieceLength;
    const to = Math.min(path.count - 1, from + pieceLength);
    const [x0, z0] = [path.x[from]!, path.z[from]!];
    const mesh = new MeshBuilder();
    const things = new ThingsBuilder();
    const heights = Float32Array.from({ length: to - from + 1 }, (_, k) => this.heightAt(from + k));

    interface Section extends Profile { at: (side: number, y?: number) => [number, number, number]; high: number; isDeck: boolean }
    const sections = Array.from({ length: to - from + 1 }, (_, k): Section => {
      const { x, z, dx, dz } = spotAt(path, from + k);
      const high = heights[k]!;
      return { ...this.profileAt(from + k), high, isDeck: this.isBridge(from + k), at: (side, y = 0) => [x - x0 - dz * side, high + y, z - z0 + dx * side] };
    });
    const kind = this.kindAt((from + to) >> 1);

    for (let k = 1; k < sections.length; k++) {
      const [a, b] = [sections[k - 1]!, sections[k]!];
      const strip = (left: (s: Section) => number, right: (s: Section) => number, tone: Tone, y = 0) => mesh.quad(a.at(left(a), y), a.at(right(a), y), b.at(right(b), y), b.at(left(b), y), tone);
      const line = (side: (s: Section) => number, wide = 0.16) => strip((s) => side(s) - wide / 2, (s) => side(s) + wide / 2, 'line', 0.03);
      const hasOther = a.middle - a.far > 4 && b.middle - b.far > 4;
      const isDeck = a.isDeck && b.isDeck;
      const i = from + k;

      strip((s) => s.left, (s) => s.right, 'asphalt');
      if (a.left - a.middle > 0.1 || b.left - b.middle > 0.1) strip((s) => s.middle, (s) => s.left, isDeck ? 'concrete' : 'verge', -0.02);
      if (a.middle - a.far > 0.2 || b.middle - b.far > 0.2) strip((s) => s.far, (s) => s.middle, 'asphalt');

      if (isDeck) {
        for (const side of [1, -1]) {
          const edge = (s: Section) => (side > 0 ? s.right : s.far) + side * 0.5;
          const wall = (low: number, high: number, tone: Tone, more = 0) => {
            mesh.quad(a.at(edge(a) + more * side, low), b.at(edge(b) + more * side, low), b.at(edge(b) + more * side, high), a.at(edge(a) + more * side, high), tone);
          };
          strip((s) => Math.min(edge(s), edge(s) - side * 0.5), (s) => Math.max(edge(s), edge(s) - side * 0.5), 'concrete', 0.12);
          wall(-1.1, 0.12, 'concrete');
          for (const [low, high] of [[0.5, 0.62], [0.95, 1.1]] as const) wall(low, high, 'steel', -0.1);
        }
        const { dx, dz } = spotAt(path, i);
        const [px, , pz] = b.at((b.right + b.far) / 2);
        if (i % 7 === 0 && b.high > 2) mesh.box([px, 0, pz], [1.6, b.high - 1, (b.right - b.far) * 0.7], [dx, dz], 'concrete');
      } else {
        // The banks. They reach the ground further out where the road is higher.
        const foot = (s: Section) => 1.4 + s.high * 1.7;
        const down = (s: Section, side: number, out: number): [number, number, number] => { const [x, , z] = s.at(side + out * foot(s)); return [x, 0, z]; };
        mesh.quad(a.at(a.right), down(a, a.right, 1), down(b, b.right, 1), b.at(b.right), 'bank');
        mesh.quad(down(a, a.far, -1), a.at(a.far), b.at(b.far), down(b, b.far, -1), 'bank');
      }

      const isMarked = kind !== 'street';
      if (isMarked) {
        line(() => 1.86, isWide(kind) ? 0.26 : 0.14);
        line((s) => s.left + 0.45, 0.16);
      }
      // Two samples with a line and two or three without one
      if (kind !== 'ramp' && (isWide(kind) ? i % 4 < 1 : i % 2 < 1)) line((s) => s.lane, 0.15);
      if (hasOther) {
        line((s) => s.middle - 0.45);
        line((s) => s.far + (kind === 'motorway' ? 2.9 : 0.6), 0.24);
        if (i % 4 < 1) line((s) => s.middle - 4.4, 0.15);
      }
      if (a.left - a.middle > 2 && b.left - b.middle > 2) {
        const at = (s: Section, y: number) => s.at((s.left + s.middle) / 2, y);
        for (const [low, high] of [[0.42, 0.55], [0.61, 0.74]] as const) mesh.quad(at(a, low), at(b, low), at(b, high), at(a, high), 'steel');
        const [[x, y, z], { dx, dz }] = [at(a, 0), spotAt(path, i)];
        mesh.quad([x, y, z], [x + dx * 0.14, y, z + dz * 0.14], [x + dx * 0.14, y + 0.7, z + dz * 0.14], [x, y + 0.7, z], 'gravel');
      }
      if (!isDeck && i % 6 === 0 && kind !== 'street') {
        const { dx, dz } = spotAt(path, i);
        const [x, y, z] = b.at(b.right + 0.7);
        things.add('post', x, y - 0.2, z, Math.atan2(-dz, dx), 1, 1, 1, 0);
      }
      if (!isWide(kind) && i % 9 === 0 && this.at(i).isTown) {
        const { dx, dz } = spotAt(path, i);
        // Only on the right side, because the camera looks from the left.
        const [x, y, z] = b.at(b.right + 1.2);
        things.add('lamp', x, y, z, Math.atan2(-dz, dx), 1, 1, 1, chance(i, 1));
      }
    }

    for (const crossing of this.crossingsIn(piece)) {
      const edges = this.profileAt(crossing.at);
      addCrossing(mesh, { ...crossing, x: crossing.x - x0, z: crossing.z - z0 }, spotAt(path, crossing.at), edges);
    }

    const country = this.countryOf(piece);
    const ref = mostOf(this.look(piece).flatMap(({ ref }) => ref ?? []));
    const signs: Sign[] = [];
    const before = piece > 0 && this.known.has(piece - 1) ? this.countryOf(piece - 1) : undefined;
    if (country && before && before !== country) signs.push({ at: from + 4, kind: 'border', country, isMotorway: isWide(kind), rows: [] });
    for (let i = from; i < to; i++) {
      if (!hasSign(path, i) || kind === 'street' || kind === 'ramp') continue;
      const rows = rowsAt(path, this.stages, i);
      if (rows.length) signs.push({ at: i, kind: 'distances', country: country ?? 'DE', isMotorway: kind === 'motorway', rows, ...(ref && { ref }) });
    }
    return { from, x: x0, z: z0, mesh: mesh.build(), things: things.build(), heights, kind, signs, ...(ref && { ref }), ...(country && { country }) };
  }

  /** Forgets what lies far behind the truck. */
  forget(before: number): void {
    for (const map of [this.known, this.crossed]) for (const piece of map.keys()) if (piece < before) map.delete(piece);
  }
}

/** A bridge above the road, with banks at both ends. It has no pillars, because they would stand between the camera and the truck. */
function addCrossing(mesh: MeshBuilder, { x, z, dx, dz, width }: Crossing, way: { dx: number; dz: number }, { far, right }: Profile): void {
  // Along the bridge, the road is wider the more slanted both cross.
  const side = dz * way.dx - dx * way.dz; // positive when the bridge leads to the right
  const [ex, ez, slant] = side > 0 ? [dx, dz, side] : [-dx, -dz, -side];
  const [start, end] = [Math.min(far - 7, 3 - free.left) / slant, (right + 6) / slant];
  const at = (along: number): [number, number] => [x + ex * along, z + ez * along];
  const [mx, mz] = at((start + end) / 2);
  mesh.box([mx, above, mz], [end - start, 0.9, width], [ex, ez], 'deck', false);
  for (const out of [1, -1]) {
    const [px, pz] = [mx - ez * out * (width / 2 - 0.1), mz + ex * out * (width / 2 - 0.1)];
    mesh.box([px, above + 0.9, pz], [end - start, 0.8, 0.12], [ex, ez], 'steel');
  }
  const [sx, sz, half, long] = [-ez, ex, width / 2, 62];
  for (const [edge, out] of [[start, -1], [end, 1]] as const) {
    const point = (along: number, across: number, y: number) => { const [px, pz] = at(edge + out * along); return [px + sx * across, y, pz + sz * across]; };
    const top = above + 0.9;
    const slope = half + top * 1.5;
    mesh.quad(point(0, -half, top), point(0, half, top), point(long, half, 0), point(long, -half, 0), 'lane');
    mesh.quad(point(0, half, top), point(0, slope, 0), point(long, half, 0), point(long, half, 0), 'bank');
    mesh.quad(point(0, -slope, 0), point(0, -half, top), point(long, -half, 0), point(long, -half, 0), 'bank');
    mesh.quad(point(0, half, top), point(0, -half, top), point(0, -slope, 0), point(0, slope, 0), 'concrete');
  }
}
