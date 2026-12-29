import { free } from './land';
import { average, chance, type Path, spotAt, step } from './path';
import { type Mesh, MeshBuilder, type Things, ThingsBuilder, type Tone } from './pieces';
import { hasSign, rowsAt, type Sign, type Stage } from './signs';
import { type Box, type Country, isInside, type Land, type LineKind } from './tiles';
import { styleAt } from './town';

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
/** Where the asphalt ends on the right, in metres from the lane of the truck. */
export const rightOf = (kind: RoadKind) => profiles[kind].right;
export const isWide = (kind: RoadKind) => kind === 'motorway' || kind === 'dual';

/** What the map says about one sample. */
interface Known { kind: RoadKind | null; isBridge: boolean; isTunnel: boolean; isWater: boolean; isTown: boolean; ref?: string; country?: Country }

/** A road or a railway that crosses above the truck. */
export interface Crossing { at: number; x: number; z: number; dx: number; dz: number; width: number }

export interface RoadPiece {
  /** The first sample. The piece also has the first one of the next piece. */
  from: number;
  x: number;
  z: number;
  mesh: Mesh;
  things: Things;
  /** Height of the road at each sample. */
  heights: Float32Array;
  /** 1 for each sample in a tunnel. */
  tunnel: Uint8Array;
  /** 1 where there is room beside the road, without a bridge or a tunnel. */
  room: Uint8Array;
  kind: RoadKind;
  ref?: string;
  country?: Country;
  signs: Sign[];
}

/** A bridge is at least this high above the land, and the road begins to rise this many samples before it. */
const [bridgeHigh, rampLong] = [4.2, 26];
/** It never rises by more than this to a bridge. On the side of a mountain, the land there is cut instead. */
const rampHigh = 7;
/** The same for a tunnel below a river: metres from the road to the bottom of the river, and samples. */
const [tunnelDeep, dipLong] = [9.5, 42];
/** The land over a tunnel is at least this high above the road, and its hall is this high inside. */
const [tunnelLand, tunnelHigh] = [8.4, 6.6];
/** Without a bridge, the road lies on a bank that is not higher than this. */
const bankHigh = 7;
/** Samples behind the mouth of a tunnel with a roof of concrete. The land begins to lie over the road below this roof. */
const mouth = 11;
/** Samples of a tunnel that is worth its name. */
const shortTunnel = 34;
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

/** How steep a road may be: metres up for each metre ahead. */
export const steepest = { motorway: 0.057, street: 0.09 };

/** How high the road lies above a line that touches only the valleys, in metres on the screen. In hills, it is in the middle between
 *  the tops and the valleys. Where a mountain is too steep for a road, the map has a tunnel through it. Then the road stays in the
 *  valley. Without that, it would climb half of the mountain, on a bank as high as a tower. */
const climb = (hill: number) => (hill < 20 ? hill / 2 : Math.max(2, 10 - (hill - 20) / 5));

/** Bends a line of heights as little as possible, so that it never rises or falls by more than told from one sample to the next one. */
export function gentle(heights: Float64Array, most: (i: number) => number): Float64Array {
  // One line lies over all tops and one under all valleys, and neither is too steep. So their middle is not too steep, either.
  const [over, under] = [heights.slice(), heights.slice()];
  const eachWay = (pass: (i: number, from: number) => void) => {
    for (let i = 1; i < heights.length; i++) pass(i, i - 1);
    for (let i = heights.length - 2; i >= 0; i--) pass(i, i + 1);
  };
  const lower = (line: Float64Array) => (i: number, from: number) => { line[i] = Math.min(line[i]!, line[from]! + Math.min(most(i), most(from))); };
  eachWay((i, from) => { over[i] = Math.max(over[i]!, over[from]! - Math.min(most(i), most(from))); });
  eachWay(lower(under));
  const road = over.map((v, i) => under[i]! + climb(v - under[i]!));
  eachWay(lower(road)); // on its way down to a valley, it can be too steep
  return road;
}

/** Stands for a tile that is not loaded yet. What is worked out with it is not remembered. */
export const unknown: Land = { areas: [], lines: [], towns: [] };

/** Tells about the road wherever the land is known. */
export class Road {
  private known = new Map<number, Known[]>();
  private crossed = new Map<number, Crossing[]>();
  /** Goes up whenever something had to be worked out without its land. */
  private doubts = 0;
  private heights = new Map<number, number>();
  private tunnels = new Map<number, boolean>();
  /** Height of the land at each sample, and of a road that follows it softly. */
  private readonly land: Float64Array;
  private readonly level: Float64Array;
  /** Height of the finished surface, for the ends of bridges. */
  surfaceAt: (x: number, z: number) => number;

  /** `landsAt` gives the land around a box, which has to be loaded already. */
  constructor(private path: Path, private stages: readonly Stage[], private landsAt: (box: Box) => Land[], natural: (x: number, z: number) => number = () => 0) {
    this.surfaceAt = natural;
    const { count, x, z, real, driven } = path;
    const every = 4;
    const some = Array.from({ length: Math.ceil(count / every) + 1 }, (_, i) => { const k = Math.min(count - 1, i * every); return natural(x[k]!, z[k]!); });
    this.land = Float64Array.from({ length: count }, (_, i) => { const k = Math.floor(i / every); return some[k]! + (some[k + 1]! - some[k]!) * (i / every - k); });
    // A motorway cuts through hills and crosses valleys on bridges. A small street goes up and down with the land.
    const reach = (i: number) => {
      const [a, b] = [Math.max(0, i - 8), Math.min(count - 1, i + 8)];
      const kmh = ((real[b]! - real[a]!) / Math.max(1, driven[b]! - driven[a]!)) * 3600;
      return 8 + 44 * Math.max(0, Math.min(1, (kmh - 45) / 40));
    };
    const wide = average(Float64Array.from({ length: count }, (_, i) => reach(i)), () => 30);
    const soft = average(average(this.land, (i) => wide[i]!), (i) => wide[i]!);
    this.level = average(gentle(soft, (i) => step * (wide[i]! > 30 ? steepest.motorway : steepest.street)), () => 9);
  }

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
    const areas = lands.flatMap((land) => land.areas.filter((a) => (a.ground === 'water' || a.ground === 'town' || a.ground === 'works' || a.ground === 'paved') && isNear(a.box)));
    const towns = lands.flatMap((land) => land.towns);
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
        kind: found ? (found.kind as RoadKind) : null, isBridge: found?.isBridge ?? false, isTunnel: found?.isTunnel ?? false, isWater, isTown: areas.some((a) => (a.ground === 'town' || (a.ground !== 'water' && styleAt(towns, x, z).kind === 'core')) && isInside(a.rings, x, z)),
        ...(found?.ref && { ref: found.ref }), ...(found?.country && { country: found.country }),
      };
    });
    if (lands.includes(unknown)) this.doubts++;
    else this.known.set(piece, all);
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
    if (this.isTunnel(i)) return false;
    let count = 0;
    for (let k = -2; k <= 2; k++) {
      const { isBridge, isWater } = this.at(i + k);
      if (isWater) return true;
      if (isBridge) count++;
    }
    return count >= 4;
  }

  /** Whether the road is in a tunnel. A short one below a railway or another street is left out. */
  isTunnel(i: number): boolean {
    let is = this.tunnels.get(i);
    if (is !== undefined) return is;
    const { doubts } = this;
    const isBelow = (at: number) => {
      let count = 0;
      for (let k = -4; k <= 4; k++) if (this.at(at + k).isTunnel) count++;
      return count >= 6;
    };
    let long = 0;
    if (isBelow(i)) for (const way of [1, -1]) for (let k = 0; k < shortTunnel && isBelow(i + k * way); k++) long++;
    is = long > shortTunnel;
    if (doubts === this.doubts) this.tunnels.set(i, is);
    return is;
  }

  /** Whether a tunnel leads below a river or a harbour. */
  private isUnderWater(i: number): boolean {
    if (!this.isTunnel(i)) return false;
    for (let k = 0; k < 40; k += 2) for (const way of [1, -1]) if (this.isTunnel(i + k * way) && this.at(i + k * way).isWater) return true;
    return false;
  }

  /** Height of the road: softly along the land, up to bridges and down into tunnels below a river. */
  heightAt(i: number): number {
    const k = Math.max(0, Math.min(this.path.count - 1, i));
    let height = this.heights.get(k);
    if (height !== undefined) return height;
    const { doubts } = this;
    let [up, down] = [0, 0];
    for (let far = 0; far < dipLong; far++) {
      for (const there of far ? [k - far, k + far] : [k]) {
        if (there < 0 || there >= this.path.count) continue;
        const over = this.level[there]! - this.land[there]!;
        if (far < rampLong && this.isBridge(there)) up = Math.max(up, Math.min(bridgeHigh - over, rampHigh) * smooth(1 - far / rampLong));
        if (this.isUnderWater(there)) down = Math.max(down, (tunnelDeep + over) * smooth(1 - far / dipLong));
      }
    }
    height = this.level[k]! + (down ? -down : up);
    if (doubts === this.doubts) this.heights.set(k, height);
    return height;
  }

  /** Height of the land under the road. */
  groundAt(i: number): number {
    const k = Math.max(0, Math.min(this.path.count - 1, i));
    const [road, land] = [this.heightAt(k), this.land[k]!];
    if (this.isTunnel(k) && this.behindMouth(k) > 5) return Math.max(land, road + tunnelLand);
    if (this.isBridge(k)) return Math.min(land, road - bridgeHigh + 0.3);
    return Math.max(road - bankHigh, Math.min(land, road - 0.35));
  }

  /** How many samples a place in a tunnel is away from the next mouth, or a little more than the roof is long. */
  private behindMouth(i: number): number {
    for (let k = 1; k <= mouth; k++) if (!this.isTunnel(i - k) || !this.isTunnel(i + k)) return k;
    return mouth + 1;
  }

  /** The samples from a mouth into the mountain, as far as the roof goes, which is a little longer than the hole. They can lie in the next piece. */
  private behind(i: number, way: 1 | -1): number[] {
    return Array.from({ length: mouth + 4 }, (_, k) => i + k * way).filter((k) => k >= 0 && k < this.path.count && this.isTunnel(k));
  }

  /** Where the land rises over a tunnel, it would cut through the hall. The roof hides the hole. */
  isOpen(i: number, side: number): boolean {
    if (!this.isTunnel(i)) return false;
    const { far, right } = this.profileAt(i);
    return side < right + 13 && side > far - 13 && this.behindMouth(i) < mouth;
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
    all = all.sort((a, b) => a.at - b.at).filter((c, i, list) => (i === 0 || c.at - list[i - 1]!.at > 9) && this.heightAt(c.at) - this.groundAt(c.at) < 3 && !this.isTunnel(c.at));
    if (!this.landsAt(box).includes(unknown)) this.crossed.set(piece, all);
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

    interface Section extends Profile { at: (side: number, y?: number) => [number, number, number]; high: number; /** Height of the land. */ low: number; isDeck: boolean; isTunnel: boolean }
    const sectionAt = (i: number): Section => {
      const { x, z, dx, dz } = spotAt(path, i);
      const high = this.heightAt(i);
      return { ...this.profileAt(i), high, low: this.groundAt(i), isDeck: this.isBridge(i), isTunnel: this.isTunnel(i), at: (side, y = 0) => [x - x0 - dz * side, high + y, z - z0 + dx * side] };
    };
    const sections = Array.from({ length: to - from + 1 }, (_, k) => sectionAt(from + k));
    const kind = this.kindAt((from + to) >> 1);

    const stripsOf = (a: Section, b: Section) => {
      const strip = (left: (s: Section) => number, right: (s: Section) => number, tone: Tone, y = 0) => mesh.quad(a.at(left(a), y), a.at(right(a), y), b.at(right(b), y), b.at(left(b), y), tone);
      return { strip, line: (side: (s: Section) => number, wide = 0.16) => strip((s) => side(s) - wide / 2, (s) => side(s) + wide / 2, 'line', 0.03) };
    };
    const hasTwoHalves = (a: Section, b: Section) => a.middle - a.far > 4 && b.middle - b.far > 4;

    // What goes on along the road. The bends of a motorway are wide, so two samples are one part there.
    for (let k = 1; k < sections.length; k++) {
      const a = sections[k - 1]!;
      const next = [sections[k]!, sections[k + 1]];
      if (isWide(kind) && next[1] && next.every((s) => s!.isDeck === a.isDeck && s!.isTunnel === a.isTunnel)) k++;
      const b = sections[k]!;
      const { strip, line } = stripsOf(a, b);
      const isDeck = a.isDeck && b.isDeck;

      strip((s) => s.left, (s) => s.right, 'asphalt');
      if (a.left - a.middle > 0.1 || b.left - b.middle > 0.1) strip((s) => s.middle, (s) => s.left, isDeck || (a.isTunnel && b.isTunnel) ? 'concrete' : 'verge', -0.02);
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
      } else if (a.isTunnel && b.isTunnel) {
        for (const edge of [(s: Section) => s.right + 1.4, (s: Section) => s.far - 1.4]) mesh.quad(a.at(edge(a), -0.1), b.at(edge(b), -0.1), b.at(edge(b), tunnelHigh), a.at(edge(a), tunnelHigh), 'tunnel');
        strip((s) => s.far - 1.4, (s) => s.right + 1.4, 'tunnel', tunnelHigh);
        for (const side of [1, -1]) strip((s) => (side > 0 ? s.right : s.far) - 1.4 * (side < 0 ? 1 : 0), (s) => (side > 0 ? s.right : s.far) + 1.4 * (side > 0 ? 1 : 0), 'concrete', 0.1);
      } else if (a.isTunnel === b.isTunnel) {
        // The banks. They reach the ground further out where the road is higher.
        const foot = (s: Section) => 1.4 + (s.high - s.low) * 1.5;
        const down = (s: Section, side: number, out: number): [number, number, number] => { const [x, , z] = s.at(side + out * foot(s)); return [x, s.low - 0.12, z]; };
        mesh.quad(a.at(a.right), down(a, a.right, 1), down(b, b.right, 1), b.at(b.right), 'bank');
        mesh.quad(down(a, a.far, -1), a.at(a.far), b.at(b.far), down(b, b.far, -1), 'bank');
      }

      const isMarked = kind !== 'street';
      if (isMarked) {
        line(() => 1.86, isWide(kind) ? 0.26 : 0.14);
        line((s) => s.left + 0.45, 0.16);
      }
      if (hasTwoHalves(a, b)) {
        line((s) => s.middle - 0.45);
        line((s) => s.far + (kind === 'motorway' ? 2.9 : 0.6), 0.24);
      }
      if (a.left - a.middle > 2 && b.left - b.middle > 2) {
        const at = (s: Section, y: number) => s.at((s.left + s.middle) / 2, y);
        for (const [low, high] of [[0.42, 0.55], [0.61, 0.74]] as const) mesh.quad(at(a, low), at(b, low), at(b, high), at(a, high), 'steel');
        const [x, y, z] = at(a, 0);
        const { dx, dz } = spotAt(path, from + k);
        mesh.quad([x, y, z], [x + dx * 0.14, y, z + dz * 0.14], [x + dx * 0.14, y + 0.7, z + dz * 0.14], [x, y + 0.7, z], 'gravel');
      }
    }

    // What repeats itself at its own distance
    for (let k = 1; k < sections.length; k++) {
      const [a, b] = [sections[k - 1]!, sections[k]!];
      const { strip, line } = stripsOf(a, b);
      const isDeck = a.isDeck && b.isDeck;
      const i = from + k;
      const isDashed = isWide(kind) ? i % 4 === 0 : i % 2 === 0;
      if (isDashed && kind !== 'ramp') line((s) => s.lane, 0.15);
      if (isDashed && hasTwoHalves(a, b)) line((s) => s.middle - 4.4, 0.15);
      if (isDeck && i % 7 === 0 && b.high - b.low > 2) {
        const { dx, dz } = spotAt(path, i);
        const [px, , pz] = b.at((b.right + b.far) / 2);
        mesh.box([px, b.low - 1, pz], [1.6, b.high - b.low, (b.right - b.far) * 0.7], [dx, dz], 'concrete');
      }
      if (a.isTunnel && b.isTunnel && i % 3) strip(() => -2.4, () => -1.9, 'light', tunnelHigh - 0.05);
      const isTown = !isWide(kind) && this.at(i).isTown;
      if (isTown && !isDeck && !b.isTunnel) {
        for (const [near, away] of [[(s: Section) => s.right, 3.2], [(s: Section) => s.far, -3.2]] as const) {
          strip((s) => Math.min(near(s), near(s) + away), (s) => Math.max(near(s), near(s) + away), 'paved', 0.13);
          mesh.quad(a.at(near(a)), b.at(near(b)), b.at(near(b), 0.13), a.at(near(a), 0.13), 'concrete');
        }
      }
      if (a.isTunnel !== b.isTunnel) addMouth(mesh, a.isTunnel ? a : b, this.behind(a.isTunnel ? from + k - 1 : from + k, a.isTunnel ? -1 : 1).map(sectionAt), (x, z) => this.surfaceAt(x + x0, z + z0));
      if (!isDeck && !b.isTunnel && !isTown && i % 6 === 0 && kind !== 'street') {
        const { dx, dz } = spotAt(path, i);
        const [x, y, z] = b.at(b.right + 0.7);
        things.add('post', x, y - 0.2, z, Math.atan2(-dz, dx), 1, 1, 1, 0);
      }
      if (isTown && !b.isTunnel && i % 9 === 0) {
        const { dx, dz } = spotAt(path, i);
        // Only on the right side, because the camera looks from the left.
        const [x, y, z] = b.at(b.right + 1.2);
        things.add('lamp', x, y, z, Math.atan2(-dz, dx), 1, 1, 1, chance(i, 1));
      }
    }

    for (const crossing of this.crossingsIn(piece)) {
      const edges = this.profileAt(crossing.at);
      addCrossing(mesh, { ...crossing, x: crossing.x - x0, z: crossing.z - z0 }, spotAt(path, crossing.at), edges, this.heightAt(crossing.at) + above, (x, z) => this.surfaceAt(x + x0, z + z0));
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
    const tunnel = Uint8Array.from(heights, (_, k) => Number(this.isTunnel(from + k)));
    const over = [piece - 1, piece, piece + 1].filter((p) => p >= 0 && p * pieceLength < path.count - 1).flatMap((p) => this.crossingsIn(p));
    const room = Uint8Array.from(heights, (_, k) => Number(!tunnel[k] && !this.isBridge(from + k) && over.every((c) => Math.abs(c.at - from - k) > 11)));
    return { from, x: x0, z: z0, mesh: mesh.build(), things: things.build(), heights, tunnel, room, kind, signs, ...(ref && { ref }), ...(country && { country }) };
  }

  /** Forgets what lies far behind the truck. */
  forget(before: number): void {
    for (const map of [this.heights, this.tunnels]) for (const i of map.keys()) if (i < before * pieceLength) map.delete(i);
    for (const map of [this.known, this.crossed]) for (const piece of map.keys()) if (piece < before) map.delete(piece);
  }
}

interface Hall { far: number; right: number; high: number; low: number; at: (side: number, y?: number) => [number, number, number] }

/** The mouth of a tunnel: a wall with an opening for the road, and a roof over the first part of the hall. `inside` goes from the
 *  mouth into the mountain. On a steep slope, the land around the hole is higher or lower than the roof, so there is a bank between them. */
function addMouth(mesh: MeshBuilder, { far, right, high, low, at }: Hall, inside: readonly Hall[], surfaceAt: (x: number, z: number) => number): void {
  const wide = 22; // on both sides of the road. In a bend, the hole is wider than on a straight road.
  const [left, end, top] = [far - 1.4, right + 1.4, Math.max(low - high, tunnelHigh) + 1];
  const wall = (from: number, to: number, bottom: number) => mesh.quad(at(from, bottom), at(to, bottom), at(to, top), at(from, top), 'concrete');
  /** From below the road, or below the land where that is lower. */
  const foot = (...sides: number[]) => Math.min(-2, ...sides.map((side) => { const [x, , z] = at(side); return surfaceAt(x, z) - high - 3; }));
  wall(left - wide, left, foot(left - wide, left - wide / 2, left));
  wall(end, end + wide, foot(end, end + wide / 2, end + wide));
  mesh.quad(at(left, foot(left, end)), at(end, foot(left, end)), at(end, -0.1), at(left, -0.1), 'concrete');
  wall(left, end, tunnelHigh);
  const roof = (s: Hall) => Math.max(s.low - s.high, tunnelHigh) + 0.3;
  /** A place on the edge of the roof, and the land above or below it. */
  const bank = (s: Hall, side: number) => {
    const foot = s.at(side, roof(s));
    return [foot, [foot[0], surfaceAt(foot[0], foot[2]), foot[2]]] as const;
  };
  const fill = ([a, over]: ReturnType<typeof bank>, [b, above]: ReturnType<typeof bank>) => mesh.quad(a, b, above, over, 'bank');
  for (let i = 1; i < inside.length; i++) {
    const [a, b] = [inside[i - 1]!, inside[i]!];
    mesh.quad(a.at(a.far - wide, roof(a)), a.at(a.right + wide, roof(a)), b.at(b.right + wide, roof(b)), b.at(b.far - wide, roof(b)), 'bank');
    for (const side of [(s: Hall) => s.far - wide, (s: Hall) => s.right + wide]) fill(bank(a, side(a)), bank(b, side(b)));
  }
  const last = inside.at(-1);
  if (last) for (let i = 0; i < 6; i++) fill(bank(last, last.far - wide + (i / 6) * (last.right - last.far + 2 * wide)), bank(last, last.far - wide + ((i + 1) / 6) * (last.right - last.far + 2 * wide)));
}

/** A bridge above the road, with banks at both ends. It has no pillars, because they would stand between the camera and the truck. */
function addCrossing(mesh: MeshBuilder, { x, z, dx, dz, width }: Crossing, way: { dx: number; dz: number }, { far, right }: Profile, above: number, surfaceAt: (x: number, z: number) => number): void {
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
    const slope = half + 11;
    const [ex1, ez1] = at(edge + out * long);
    const [sx1, sz1] = at(edge);
    // Both ends of the bank lie on the land, however high it is there.
    const [end0, foot] = [surfaceAt(ex1, ez1) + 0.05, surfaceAt(sx1, sz1) - 1.5];
    mesh.quad(point(0, -half, top), point(0, half, top), point(long, half, end0), point(long, -half, end0), 'lane');
    mesh.quad(point(0, half, top), point(0, slope, foot), point(long, half + 2, end0 - 2), point(long, half, end0), 'bank');
    mesh.quad(point(0, -slope, foot), point(0, -half, top), point(long, -half, end0), point(long, -half - 2, end0 - 2), 'bank');
    mesh.quad(point(0, half, top), point(0, -half, top), point(0, -slope, foot), point(0, slope, foot), 'concrete');
  }
}
