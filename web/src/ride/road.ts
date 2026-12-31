import { liftFor } from './camera';
import { average, chance, type Path, spotAt, step } from './path';
import { besideWay, type Mesh, MeshBuilder, type Things, ThingsBuilder, type Tone } from './pieces';
import { hasSign, rowsAt, type Sign, type Stage } from './signs';
import { addMouth as addOpening } from './mouths';
import { type Lifted, type OwnRoad, placeAt, type Raised, room } from './net';
import { addRaised } from './strips';
import { type Box, type Country, isInside, type Land, type Line, type LineKind } from './tiles';
import { addRing, type Arm, flattens, isRound, type Ring } from './round';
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
interface Known { line?: Line; /** Another road or a railway goes through below. */ isOver?: boolean; kind: RoadKind | null; isBridge: boolean; isTunnel: boolean; isWater: boolean; isTown: boolean; ref?: string; country?: Country }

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
  /** Metres by which the camera has to be higher at each sample, see liftFor. */
  lift: { beside: Float32Array; behind: Float32Array };
}

/** A bridge is at least this high above the land. The road rises to it by this much with each sample, and begins at most this many samples before it. */
/** Without a bridge, the road lies on a bank that is not higher than this. */
const bankHigh = 7;
/** How steep the land beside the road is, up to where it counts as flat and from where as a mountain. */
const [gentleLand, steepLand] = [0.09, 0.2];
const [bridgeHigh, rampSlope, rampLong] = [5.2, 0.24, 66];
/** The way up begins and ends with a curve: metres of height at its foot, and samples at its top. */
const [foot, crest] = [0.9, 7];
/** Samples before and behind the place where two halves become one road. */
const joinLong = 13;
/** On a steep slope, the road comes down from a bridge by at least this much more than its level with each sample. */
const rampLeast = 0.1;
/** It never rises by more than this to a bridge. On the side of a mountain, the land there is cut instead. */
const rampHigh = 7.5;
/** The same for a tunnel below a river: metres from the road to the bottom of the river, and samples. */
const [tunnelDeep, dipLong] = [9.5, 42];
/** The land over a tunnel is at least this high above the road, and its hall is this high inside. */
const [tunnelLand, tunnelHigh] = [8.4, 6.6];
/** Samples behind the mouth of a tunnel with a roof of concrete. The land begins to lie over the road below this roof. */
const mouth = 11;
/** Samples of a tunnel that is worth its name. */
const shortTunnel = 34;
/** Where the road goes over itself, metres from one lane to the other one. */
const loopHigh = 5.7;
const loopSquare = 24;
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
export class Road implements OwnRoad {
  private known = new Map<number, Known[]>();
  /** What was worked out while a part of the land was missing. It counts only until more land has come. */
  private guessed = new Map<number, Known[]>();
  private guessedHeights = new Map<number, number>();
  private guessedTunnels = new Map<number, boolean>();
  private fits = new WeakMap<Raised, Raised | null>();
  private profiles = new Map<number, Profile>();
  /** Goes up whenever something had to be worked out without its land. */
  private doubts = 0;
  private heights = new Map<number, number>();
  private tunnels = new Map<number, boolean>();
  /** Height of the land at each sample, and of a road that follows it softly. */
  private readonly land: Float64Array;
  private readonly level: Float64Array;
  /** From 0 in flat land and between low hills to 1 on the side of a mountain. */
  private readonly slopes: Float64Array;
  /** The other roads beside a piece that are not on the land. Whoever knows them sets this. */
  /** The height of the land around, with everything that was changed for the road. */
  surfaceAt: (x: number, z: number) => number;
  liftedAt: (piece: number) => Lifted = () => ({ parts: [], above: [], joined: { right: new Set(), far: new Set() }, below: new Set(), beside: { right: new Map(), far: new Map() }, level: { right: new Set(), far: new Set() }, mouths: [], arms: [] });
  /** The roundabouts on the way. More are found while the land is loading. */
  rings: readonly Ring[] = [];

  /** `landsAt` gives the land around a box, which has to be loaded already. */
  constructor(private path: Path, private stages: readonly Stage[], private landsAt: (box: Box) => Land[], natural: (x: number, z: number) => number = () => 0) {
    this.surfaceAt = natural;
    const { count, x, z, real, driven } = path;
    const every = 4;
    const some = Array.from({ length: Math.ceil(count / every) + 1 }, (_, i) => { const k = Math.min(count - 1, i * every); return natural(x[k]!, z[k]!); });
    this.land = Float64Array.from({ length: count }, (_, i) => { const k = Math.floor(i / every); return some[k]! + (some[k + 1]! - some[k]!) * (i / every - k); });
    const across = some.map((high, i) => {
      const k = Math.max(1, Math.min(count - 2, i * every));
      const [dx, dz] = [x[k + 1]! - x[k - 1]!, z[k + 1]! - z[k - 1]!];
      const out = 45 / (Math.hypot(dx, dz) || 1);
      return Math.max(...[out, -out].map((o) => Math.abs(natural(x[k]! - dz * o, z[k]! + dx * o) - high))) / 45;
    });
    const steep = average(Float64Array.from(across, (_, i) => smooth(Math.max(0, Math.min(1, (Math.max(...across.slice(Math.max(0, i - 4), i + 5)) - gentleLand) / (steepLand - gentleLand))))), () => 4);
    this.slopes = Float64Array.from({ length: count }, (_, i) => { const k = Math.floor(i / every); return steep[k]! + (steep[Math.min(steep.length - 1, k + 1)]! - steep[k]!) * (i / every - k); });
    // A motorway cuts through hills and crosses valleys on bridges. A small street goes up and down with the land.
    const reach = (i: number) => {
      const [a, b] = [Math.max(0, i - 8), Math.min(count - 1, i + 8)];
      const kmh = ((real[b]! - real[a]!) / Math.max(1, driven[b]! - driven[a]!)) * 3600;
      return 8 + 44 * Math.max(0, Math.min(1, (kmh - 45) / 40));
    };
    const wide = average(Float64Array.from({ length: count }, (_, i) => reach(i)), () => 30);
    const soft = average(average(this.land, (i) => wide[i]!), (i) => wide[i]!);
    // In a hairpin bend, samples can be closer to each other than elsewhere.
    const long = (i: number) => Math.min(step, ...[i - 1, i].filter((k) => k >= 0 && k + 1 < count).map((k) => Math.hypot(x[k + 1]! - x[k]!, z[k + 1]! - z[k]!)));
    this.level = average(gentle(soft, (i) => long(i) * (wide[i]! > 30 ? steepest.motorway : steepest.street)), () => 9);
    this.loops = this.findLoops();
  }

  /** The places where the way crosses itself, with both samples in both orders. */
  private readonly loops: { low: number; high: number }[];

  private readonly squares = new Map<number, number[]>();

  private findLoops(): Road['loops'] {
    const { x, z, count } = this.path;
    const size = loopSquare;
    const { squares } = this;
    const found: Road['loops'] = [];
    for (let i = 0; i + 1 < count; i++) {
      const [a, b] = [Math.floor(x[i]! / size), Math.floor(z[i]! / size)];
      for (let u = a - 1; u <= a + 1; u++) for (let v = b - 1; v <= b + 1; v++) for (const k of squares.get(u * 1_000_003 + v) ?? []) {
        if (i - k < 12) continue;
        const [ax, az, bx, bz] = [x[i + 1]! - x[i]!, z[i + 1]! - z[i]!, x[k + 1]! - x[k]!, z[k + 1]! - z[k]!];
        const across = ax * bz - az * bx;
        const [cx, cz] = [x[k]! - x[i]!, z[k]! - z[i]!];
        const [s, t] = [(cx * bz - cz * bx) / across, (cx * az - cz * ax) / across];
        if (s >= 0 && s < 1 && t >= 0 && t < 1) found.push({ low: k, high: i }, { low: i, high: k });
      }
      const key = a * 1_000_003 + b;
      const list = squares.get(key);
      if (list) list.push(i);
      else squares.set(key, [i]);
    }
    return found;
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
    all = this.guessed.get(piece);
    if (all) {
      this.doubts++;
      return all;
    }
    const from = piece * pieceLength;
    const box = this.boxOf(from, from + pieceLength, 16);
    const lands = this.landsAt(box);
    const isNear = (b: Box) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3];
    const parts = lands.flatMap((land) => land.lines.filter((l) => (carRoads.has(l.kind) || l.kind === 'river' || l.kind === 'rail') && isNear(l.box)).flatMap((line) =>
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
        else if (line.kind !== 'rail') {
          const cost = far + 14 * Math.abs((lx * dz - lz * dx) / long);
          if (cost < best) [best, found] = [cost, line];
        }
      }
      return {
        kind: found ? (found.kind as RoadKind) : null, isBridge: found?.isBridge ?? false, isTunnel: found?.isTunnel ?? false, isWater, // In the middle of a town, houses stand on both sides, also where the map has no area for it.
        isTown: !isWater && (styleAt(towns, x, z).kind === 'core' || areas.some((a) => a.ground === 'town' && isInside(a.rings, x, z))),
        ...(found && { line: found }), ...(found?.ref && { ref: found.ref }), ...(found?.country && { country: found.country }),
      };
    });
    // A bridge is often so short on the screen that it has only one or two samples. If a road goes through, it has to be a real one.
    const under = parts.filter(({ line }) => !line.isBridge && (line.kind === 'motorway' || line.kind === 'road' || line.kind === 'rail' || line.kind === 'ramp'));
    all.forEach((known, k) => {
      if (![-2, -1, 0, 1, 2].some((n) => all![k + n]?.isBridge)) return;
      const [a, b] = [spotAt(this.path, from + k), spotAt(this.path, from + k + 1)];
      known.isOver = under.some(({ line, ax, az, bx, bz }) => {
        if (line === known.line) return false;
        const cross = (b.x - a.x) * (bz - az) - (b.z - a.z) * (bx - ax);
        const [t, u] = [((ax - a.x) * (bz - az) - (az - a.z) * (bx - ax)) / cross, ((ax - a.x) * (b.z - a.z) - (az - a.z) * (b.x - a.x)) / cross];
        return t >= 0 && t < 1 && u >= 0 && u <= 1 && Math.abs(cross) > 0.2 * Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(bx - ax, bz - az);
      });
    });
    if (lands.includes(unknown)) {
      this.doubts++;
      this.guessed.set(piece, all);
    } else this.known.set(piece, all);
    return all;
  }

  private at(i: number): Known {
    const k = Math.max(0, Math.min(this.path.count - 1, i));
    return this.look(Math.floor(k / pieceLength))[k % pieceLength]!;
  }

  /** The ring that a sample belongs to, with some samples around it. */
  private ringAt(i: number, more = 0): Ring | undefined {
    return this.rings.length ? this.rings.find((r) => i > r.open - more && i < r.close + more) : undefined;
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

  /** The map has a bridge here, but nothing larger than a path or a small street goes through below it. */
  hasPassage(i: number): boolean {
    for (let k = -4; k <= 4; k++) if (this.at(i + k).isBridge) return true;
    return false;
  }

  /** Whether the road leaves the ground here. Small bridges over a path are left out. */
  isBridge(i: number): boolean {
    if (this.isTunnel(i)) return false;
    for (let k = -2; k <= 2; k++) if (this.at(i + k).isOver) return true;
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
    is = this.guessedTunnels.get(i);
    if (is !== undefined) {
      this.doubts++;
      return is;
    }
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
    else this.guessedTunnels.set(i, is);
    return is;
  }

  /** Whether a tunnel leads below a river or a harbour. */
  private isUnderWater(i: number): boolean {
    if (!this.isTunnel(i)) return false;
    for (let k = 0; k < 40; k += 2) for (const way of [1, -1]) if (this.isTunnel(i + k * way) && this.at(i + k * way).isWater) return true;
    return false;
  }

  /** Height of the road. A roundabout is flat, and the road comes to its height in time. */
  heightAt(i: number): number {
    const own = this.plainHeightAt(i);
    const ring = this.ringAt(i, flattens);
    if (!ring) return own;
    let [sum, count] = [0, 0];
    for (let k = ring.enter; k <= ring.leave; k += 2, count++) sum += this.plainHeightAt(k);
    const away = Math.max(0, ring.open - i, i - ring.close);
    return own + (sum / Math.max(1, count) - own) * smooth(1 - away / flattens);
  }

  /** Height of the road without roundabouts. Where it goes over itself, as in the loop of a junction, the upper part is high enough for a truck. */
  private plainHeightAt(i: number): number {
    let height = this.baseHeightAt(i);
    for (const { low, high } of this.loops) {
      // On the way to the lower part there can be less room than on the other side.
      const long = i > high === low > high ? Math.min(52, Math.abs(high - low) * 0.95) : 52;
      if (Math.abs(i - high) >= long) continue;
      const between = this.baseHeightAt(high) - this.baseHeightAt(low);
      // Almost at the same height, it is a junction.
      if (between > 1.5) height += Math.max(0, loopHigh - between) * smooth(1 - Math.abs(i - high) / long);
    }
    return height;
  }

  /** The height softly along the land, up to bridges and down into tunnels below a river. */
  private baseHeightAt(i: number): number {
    const k = Math.max(0, Math.min(this.path.count - 1, i));
    let height = this.heights.get(k);
    if (height !== undefined) return height;
    height = this.guessedHeights.get(k);
    if (height !== undefined) {
      this.doubts++;
      return height;
    }
    const { doubts } = this;
    let [up, down] = [0, 0];
    for (let far = 0; far < Math.max(dipLong, rampLong); far++) {
      for (const there of far ? [k - far, k + far] : [k]) {
        if (there < 0 || there >= this.path.count) continue;
        const over = this.level[there]! - this.land[there]!;
        if (far < rampLong && this.isBridge(there)) up = Math.max(up, this.riseTo(there, far, over, this.level[k]!));
        if (far < dipLong && this.isUnderWater(there)) down = Math.max(down, (tunnelDeep + over) * smooth(1 - far / dipLong));
      }
    }
    height = this.level[k]! + (down ? -down : up);
    if (doubts === this.doubts) this.heights.set(k, height);
    else this.guessedHeights.set(k, height);
    return height;
  }

  /** How much higher than its level a road is, some samples before a bridge. */
  private riseTo(bridge: number, far: number, over: number, level: number): number {
    const top = this.level[bridge]! + Math.min(bridgeHigh - over, rampHigh);
    const along = far < crest ? (far * far) / (2 * crest) : far - crest / 2;
    // Down a steep hill, the ramp would never meet the road, so there it comes down to it by at least a little with each sample.
    const falls = far ? (this.level[bridge]! - level) / far : 0;
    const more = top - rampSlope * along - level - Math.max(0, falls - (rampSlope - rampLeast)) * far;
    const soft = more > foot ? more : more < -foot ? 0 : (more + foot) ** 2 / (4 * foot);
    // Down a long hill, it would never meet its level.
    return soft * smooth(Math.min(1, (rampLong - far) / 40));
  }

  /** Whether a lower part of the same way comes closer to the middle of a sample than told. */
  private hasItselfBelow(i: number, reach: number): boolean {
    const { x, z } = this.path;
    const { far, right } = this.edgesAt(i);
    const [px, pz] = placeAt(this.path, i, (far + right) / 2);
    const [a, b] = [Math.floor(px / loopSquare), Math.floor(pz / loopSquare)];
    for (let u = a - 1; u <= a + 1; u++) for (let v = b - 1; v <= b + 1; v++) for (const k of this.squares.get(u * 1_000_003 + v) ?? []) {
      if (Math.abs(k - i) < 12 || this.heightAt(i) - this.heightAt(k) < 2.5) continue;
      const other = this.edgesAt(k);
      const side = besideWay(this.path, [k], px, pz);
      if (Math.hypot(x[k]! - px, z[k]! - pz) < Math.max(-other.far, other.right) + reach && side > other.far - reach && side < other.right + reach) return true;
    }
    return false;
  }

  /** What the banks of a piece have to leave free, together with other parts of the same way that come by lower down, as in a loop. */
  private withItself({ below, beside }: Pick<Lifted, 'below' | 'beside'>, piece: number): Pick<Lifted, 'below' | 'beside'> {
    const { x, z, count } = this.path;
    const all = { below: new Set(below), beside: { right: new Map(beside.right), far: new Map(beside.far) } };
    for (let i = Math.max(0, piece * pieceLength - 1); i <= Math.min(count - 1, (piece + 1) * pieceLength + 1); i++) {
      const [a, b] = [Math.floor(x[i]! / loopSquare), Math.floor(z[i]! / loopSquare)];
      for (let u = a - 1; u <= a + 1; u++) for (let v = b - 1; v <= b + 1; v++) for (const k of this.squares.get(u * 1_000_003 + v) ?? []) {
        if (Math.abs(k - i) < 12 || this.heightAt(i) - this.heightAt(k) < 2.5) continue;
        const side = besideWay(this.path, [i], x[k]!, z[k]!);
        const [own, other] = [this.edgesAt(i), this.edgesAt(k)];
        // Only what is beside this sample, and not in front of it
        if (Math.abs(side) > 26 || Math.hypot(x[k]! - x[i]!, z[k]! - z[i]!) > 26) continue;
        const wide = Math.max(-other.far, other.right);
        const [toRight, toFar] = [side - wide - own.right, own.far - side - wide];
        if (toRight < 0.3 && toFar < 0.3) all.below.add(i);
        else if (toRight > 0) all.beside.right.set(i, Math.min(all.beside.right.get(i) ?? 99, toRight));
        else all.beside.far.set(i, Math.min(all.beside.far.get(i) ?? 99, toFar));
      }
    }
    return all;
  }

  /** The land, or another part of the way that goes over it. */
  private topAt(x: number, z: number, at: number): number {
    let top = this.surfaceAt(x, z);
    const [a, b] = [Math.floor(x / loopSquare), Math.floor(z / loopSquare)];
    for (let u = a - 1; u <= a + 1; u++) for (let v = b - 1; v <= b + 1; v++) for (const k of this.squares.get(u * 1_000_003 + v) ?? []) {
      if (Math.abs(k - at) < 12 || Math.hypot(this.path.x[k]! - x, this.path.z[k]! - z) > 7) continue;
      top = Math.max(top, this.heightAt(k));
    }
    return top;
  }

  /** How much higher the camera has to be along a piece, softly from one sample to the next. */
  private liftAlong(from: number, to: number): RoadPiece['lift'] {
    const more = 14;
    // While the camera or the truck is in a tunnel, or soon will be, the camera cannot rise. From 0 there to 1 some samples further.
    const [first, last] = [from - more - 26, to + more + 36];
    const inTunnel = Array.from({ length: last - first + 1 }, (_, k) => first + k).filter((i) => i >= 0 && i < this.path.count && this.isTunnel(i));
    const tunnelNear = (i: number, view: 'beside' | 'behind') => {
      const back = view === 'behind' ? 10 : 3;
      return inTunnel.reduce((least, t) => Math.min(least, smooth(Math.min(1, Math.max(0, i - back - t, t - i - 20) / 14))), 1);
    };
    const along = (view: 'beside' | 'behind') => {
      const need = Float64Array.from({ length: to - from + 1 + 2 * more }, (_, n) => {
        // Every other sample is enough, because the highest one around counts.
        if (n % 2) return 0;
        const i = Math.max(0, Math.min(this.path.count - 1, from - more + n));
        return tunnelNear(i, view) === 0 ? 0 : liftFor(this.path, i, view, (at) => this.heightAt(Math.round(at)), (x, z) => this.topAt(x, z, i));
      });
      const most = need.map((_, n) => Math.max(...need.subarray(Math.max(0, n - 6), n + 7)));
      const soft = average(average(most, () => 4), () => 4);
      return Float32Array.from({ length: to - from + 1 }, (_, k) => soft[more + k]! * tunnelNear(from + k, view));
    };
    return { beside: along('beside'), behind: along('behind') };
  }

  /** Height of the land under the road. */
  groundAt(i: number): number {
    const k = Math.max(0, Math.min(this.path.count - 1, i));
    const [road, land] = [this.heightAt(k), this.land[k]!];
    if (this.isTunnel(k) && this.behindMouth(k) > 5) return Math.max(land, road + tunnelLand);
    if (this.isBridge(k)) return Math.min(land, road - bridgeHigh + 0.3);
    // On the side of a mountain, the land rises and falls with the road in a strip along it. Elsewhere it stays where it is, and the road
    // lies on a bank.
    const strip = this.slopes[k]!;
    return Math.max(road - bankHigh, Math.min(land, road - 0.55)) * (1 - strip) + (road - 0.55) * strip;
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
    const { far, right } = this.profileOf(i);
    return side < right + 13 && side > far - 13 && this.behindMouth(i) < mouth;
  }

  /** Behind the mouth the land is below the road, up to where the hole in it begins. It is cut out in squares of up to 9 metres. */
  lidAt(i: number): number | null {
    return this.behindMouth(i) > 3 ? null : this.heightAt(i) - 0.35;
  }

  /** The edges at a sample. Where the kind changes, one profile turns into the other. */
  profileOf(i: number): Profile {
    const old = this.profiles.get(i);
    if (old) return old;
    const { doubts } = this;
    const reach = 5;
    const sum: Profile = { far: 0, middle: 0, left: 0, right: 0, lane: 0 };
    for (let k = -reach; k <= reach; k++) {
      const ring = this.ringAt(i + k);
      const profile = profiles[ring && i + k > ring.enter - 4 && i + k < ring.leave + 4 ? 'ramp' : this.kindAt(i + k)];
      for (const edge of Object.keys(sum) as (keyof Profile)[]) sum[edge] += profile[edge] / (2 * reach + 1);
    }
    this.joinHalves(i, sum);
    if (doubts === this.doubts) this.profiles.set(i, sum);
    return sum;
  }

  /**
   * Where two halves become one road, the green strip between them closes first. Then the other half gets narrower on the asphalt of the own
   * one, until only its lane is left. Otherwise it would end as a point in the grass, and its cars would come out of nothing.
   */
  private joinHalves(i: number, sum: Profile): void {
    let [halves, count] = [0, 0];
    let wide: Profile | null = null;
    for (let k = -joinLong; k <= joinLong; k++) {
      const kind = this.kindAt(i + k);
      count++;
      if (!isWide(kind)) continue;
      halves++;
      wide ??= profiles[kind];
    }
    if (!wide || halves === count) return;
    const gone = 1 - halves / count;
    const [strip, half] = [wide.left - wide.middle, wide.middle - wide.far];
    sum.middle = sum.left - strip * (1 - smooth(Math.min(1, gone / 0.4)));
    sum.far = sum.middle - half * (1 - smooth(Math.max(0, Math.min(1, (gone - 0.3) / 0.6))));
  }

  slopeAt(i: number): number {
    return this.slopes[Math.max(0, Math.min(this.path.count - 1, Math.round(i)))]!;
  }

  isKnot(i: number): boolean {
    return this.loops.some(({ low, high }) => Math.abs(i - low) < 25 && Math.abs(this.heightAt(high) - this.heightAt(low)) < 2);
  }

  movedAt(i: number): number {
    return this.path.moved[Math.max(0, Math.min(this.path.count - 1, i))]!;
  }

  lineAt(i: number): Line | undefined {
    return this.at(i).line;
  }

  edgesAt(i: number): { far: number; right: number } {
    const { far, right } = this.profileOf(i);
    return { far, right };
  }

  isTown(i: number): boolean {
    return this.at(i).isTown;
  }

  isWide(i: number): boolean {
    return isWide(this.kindAt(i));
  }

  /** Where another road begins on the own one and leaves it on one side, it does not stick out on the other side. */
  private besideOwn(p: Raised): Raised {
    const { way, at } = p;
    const last = way.x.length - 1;
    for (const [is, end, inner] of [[way.start === 'own' && way.slips.start, 0, Math.min(last, 9)], [way.end === 'own' && way.slips.end, last, Math.max(0, last - 9)]] as const) {
      if (!is || Math.abs(at - end) > 10 || way.sample[at]! < 0 || way.sample[at + 1]! < 0 || way.turn[at]! > 0.6) continue;
      const toRight = way.side[inner]! > way.side[end]!;
      const by = Math.max(...[at, at + 1].map((i) => {
        const { far, right } = this.edgesAt(Math.round(way.sample[i]!));
        const half = (way.width / 2) * Math.sqrt(1 - way.turn[i]! ** 2);
        return toRight ? far - (way.side[i]! - half) : way.side[i]! + half - right;
      }));
      if (by < 0.15 || by > way.width * 0.8) continue;
      const isSame = way.sample[at + 1]! >= way.sample[at]!;
      return { ...p, slim: toRight === isSame ? [by, 0] : [0, by] };
    }
    return p;
  }

  /** A part of another road as it has room beside the own one: as it is, narrower on the side of the own road, or not at all. */
  fitting(p: Raised): Raised | null {
    let fits = this.fits.get(p);
    if (fits !== undefined) return fits;
    fits = null;
    const { way, at } = p;
    const at0 = Math.round(way.sample[at]!);
    if (!this.isInWay(p)) fits = this.besideOwn(p);
    else if (at0 >= 0 && way.turn[at]! < 0.6) {
      const { far, right } = this.edgesAt(at0);
      const isRight = way.side[at]! > (far + right) / 2;
      const room = Math.min(...[at, at + 1].map((i) => (isRight ? way.side[i]! - right : far - way.side[i]!)));
      const by = way.width / 2 - room + 0.2;
      // Which side of the other road looks to the own one depends on where it leads.
      const isSame = way.sample[at + 1]! >= way.sample[at]!;
      const slim: Raised = { ...p, slim: isRight === isSame ? [by, 0] : [0, by] };
      if (by > 0 && by < way.width * 0.7 && !this.isInWay(slim)) fits = slim;
    }
    this.fits.set(p, fits);
    return fits;
  }

  /** Whether a part of another road would be in the room of the own one, up to where a truck ends. There is no place for it then. */
  isInWay(p: Raised): boolean {
    const { sample, side } = p.way;
    if (sample[p.at]! < 0 || Math.min(Math.abs(side[p.at]!), Math.abs(side[p.at + 1]!)) > 34) return false;
    const mesh = new MeshBuilder();
    addRaised(mesh, [p], this, 0, 0);
    const { position, index } = mesh.build();
    const { x, z, count } = this.path;
    const [first, last] = [Math.max(1, Math.round(Math.min(sample[p.at]!, sample[p.at + 1]!)) - 9), Math.min(count - 2, Math.round(Math.max(sample[p.at]!, sample[p.at + 1]!)) + 9)];
    for (let t = 0; t < index.length; t += 3) {
      const corners = [0, 1, 2].map((k) => { const i = index[t + k]! * 3; return [position[i]!, position[i + 1]!, position[i + 2]!] as const; });
      const long = Math.max(...[0, 1, 2].map((k) => Math.hypot(corners[k]![0] - corners[(k + 1) % 3]![0], corners[k]![2] - corners[(k + 1) % 3]![2])));
      const parts = Math.max(1, Math.ceil(long / 1.2));
      for (let u = 0; u <= parts; u++) for (let v = 0; v <= parts - u; v++) {
        const w = parts - u - v;
        const [px, py, pz] = [0, 1, 2].map((a) => (corners[0]![a]! * u + corners[1]![a]! * v + corners[2]![a]! * w) / parts) as [number, number, number];
        let [best, at] = [Infinity, -1];
        for (let i = first; i <= last; i++) { const d = (x[i]! - px) ** 2 + (z[i]! - pz) ** 2; if (d < best) [best, at] = [d, i]; }
        if (at < 0 || best > 24 ** 2) continue;
        const [wx, wz] = [x[at + 1]! - x[at - 1]!, z[at + 1]! - z[at - 1]!];
        const wide = Math.hypot(wx, wz) || 1;
        const beside = (wx * (pz - z[at]!) - wz * (px - x[at]!)) / wide;
        const { far, right } = this.edgesAt(at);
        if (beside > right - 0.3 || beside < far + 0.3) continue;
        const ahead = ((px - x[at]!) * wx + (pz - z[at]!) * wz) / wide / step;
        const high = py - (this.heightAt(at) + (this.heightAt(at + Math.sign(ahead)) - this.heightAt(at)) * Math.min(1, Math.abs(ahead)));
        if (high > 0.03 && high < room) return true;
      }
    }
    return false;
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

    const lifted = this.liftedAt(piece);
    const { joined, level } = lifted;
    const { below, beside } = this.withItself(lifted, piece);
    interface Section extends Profile { at: (side: number, y?: number) => [number, number, number]; high: number; /** Height of the land. */ low: number; isDeck: boolean; isTunnel: boolean }
    const sectionAt = (i: number): Section => {
      const { x, z, dx, dz } = spotAt(path, i);
      const high = this.heightAt(i);
      return { ...this.profileOf(i), high, low: this.groundAt(i), isDeck: this.isBridge(i) || below.has(i), isTunnel: this.isTunnel(i), at: (side, y = 0) => [x - x0 - dz * side, high + y, z - z0 + dx * side] };
    };
    const sections = Array.from({ length: to - from + 1 }, (_, k) => sectionAt(from + k));
    const kind = this.kindAt((from + to) >> 1);
    // In front of a mouth there is no line, no pavement and no post.
    const mouths = [piece - 1, piece, piece + 1].flatMap((p) => (p < 0 ? [] : p === piece ? lifted.mouths : this.liftedAt(p).mouths)).map(({ mouth }) => mouth).sort((a, b) => a.from - b.from);
    /** The shares of a part between two samples where no road opens into this one. */
    const closed = (isRight: boolean, start: number, end: number): [number, number][] => {
      const parts: [number, number][] = [];
      let at = 0;
      for (const m of mouths) {
        const [a, b] = [(m.from - start) / (end - start), (m.to - start) / (end - start)];
        if (m.isRight !== isRight || b <= at || a >= 1) continue;
        if (a > at + 0.02) parts.push([at, a]);
        at = b;
      }
      if (at < 0.98) parts.push([at, 1]);
      return parts;
    };
    const hasMouth = (isRight: boolean, i: number) => mouths.some((m) => m.isRight === isRight && i > m.from - 0.4 && i < m.to + 0.4);

    const stripsOf = (a: Section, b: Section) => {
      const strip = (left: (s: Section) => number, right: (s: Section) => number, tone: Tone, y = 0, [from, to]: readonly [number, number] = [0, 1]) => {
        const mix = (side: (s: Section) => number, t: number) => { const [p, q] = [a.at(side(a), y), b.at(side(b), y)]; return p.map((v, n) => v + (q[n]! - v) * t); };
        mesh.quad(mix(left, from), mix(right, from), mix(right, to), mix(left, to), tone);
      };
      return { strip, line: (side: (s: Section) => number, wide = 0.16, parts: readonly (readonly [number, number])[] = [[0, 1]]) => { for (const part of parts) strip((s) => side(s) - wide / 2, (s) => side(s) + wide / 2, 'line', 0.03, part); } };
    };
    const hasTwoHalves = (a: Section, b: Section) => a.middle - a.far > 4 && b.middle - b.far > 4;

    // What goes on along the road. The bends of a motorway are wide, so two samples are one part there.
    for (let k = 1; k < sections.length; k++) {
      const before = from + k - 1;
      const a = sections[k - 1]!;
      const next = [sections[k]!, sections[k + 1]];
      if (isWide(kind) && next[1] && next.every((s) => s!.isDeck === a.isDeck && s!.isTunnel === a.isTunnel)) k++;
      const b = sections[k]!;
      // The ring is one shape, with the ends of all roads that come to it.
      if (isRound(this.rings, from + k - 0.5) || isRound(this.rings, before + 0.5)) continue;
      const { strip, line } = stripsOf(a, b);
      const isDeck = a.isDeck && b.isDeck;

      strip((s) => s.left, (s) => s.right, 'asphalt');
      if (a.left - a.middle > 0.1 || b.left - b.middle > 0.1) strip((s) => s.middle, (s) => s.left, isDeck || (a.isTunnel && b.isTunnel) ? 'concrete' : 'verge', -0.02);
      if (a.middle - a.far > 0.2 || b.middle - b.far > 0.2) strip((s) => s.far, (s) => s.middle, 'asphalt');

      if (isDeck) {
        for (const side of [1, -1]) {
          // Where another road leaves on the same bridge, nothing stands between them.
          const [joins, isLevel] = side > 0 ? [joined.right, level.right] : [joined.far, level.far];
          if (joins.has(from + k) || isLevel.has(from + k)) continue;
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
        const lowAt = (s: Section, side: 1 | -1) => {
          const edge = side > 0 ? s.right : s.far;
          return Math.min(s.low, ...[0.6, 3.2].map((out) => { const [x, , z] = s.at(edge + side * out); return this.surfaceAt(x + x0, z + z0); }));
        };
        const foot = (s: Section, i: number, side: 1 | -1) => {
          const wish = 1.4 + (s.high - lowAt(s, side)) * 1.5;
          const free = beside[side > 0 ? 'right' : 'far'].get(i);
          return free === undefined ? wish : Math.max(0.05, Math.min(wish, free - 0.5));
        };
        const down = (s: Section, i: number, edge: number, side: 1 | -1): [number, number, number] => { const [x, , z] = s.at(edge + side * foot(s, i, side)); return [x, lowAt(s, side) - 0.12, z]; };
        // They begin a little lower, so that a road that joins is not under them.
        const mix = (p: readonly number[], q: readonly number[], t: number) => p.map((v, n) => v + (q[n]! - v) * t);
        for (const [edge, side] of [['right', 1], ['far', -1]] as const) for (const [t, u] of closed(side > 0, before, from + k)) {
          // Where the edge lies on another road, both are one surface.
          if (level[edge].has(before) || level[edge].has(from + k)) continue;
          const [near, away] = [[a.at(a[edge], -0.06), b.at(b[edge], -0.06)], [down(a, before, a[edge], side), down(b, from + k, b[edge], side)]] as const;
          const isWall = [[a, before], [b, from + k]].some(([s, i]) => (s as Section).high - lowAt(s as Section, side) > 0.7 && foot(s as Section, i as number, side) < ((s as Section).high - lowAt(s as Section, side)) * 0.8);
          const tone = isWall ? 'concrete' : 'bank';
          const [p, q, r, v] = [mix(near[0], near[1], t), mix(away[0], away[1], t), mix(away[0], away[1], u), mix(near[0], near[1], u)];
          if (side > 0) mesh.quad(p, q, r, v, tone);
          else mesh.quad(q, p, v, r, tone);
        }
      }

      const isMarked = kind !== 'street';
      if (isMarked) {
        // Where another road joins, the line has gaps.
        if (!joined.right.has(from + k) || (k >> 1) % 2) line(() => 1.86, isWide(kind) ? 0.26 : 0.14, closed(true, before, from + k));
        if (hasTwoHalves(a, b) || !(level.far.has(before) || level.far.has(from + k)) || (k >> 1) % 2) line((s) => (hasTwoHalves(a, b) ? s.left : s.far) + 0.45, 0.16, hasTwoHalves(a, b) ? undefined : closed(false, before, from + k));
      }
      if (hasTwoHalves(a, b)) {
        if (a.left - a.middle > 0.25 && b.left - b.middle > 0.25) line((s) => s.middle - 0.45);
        if (!level.far.has(before) && !level.far.has(from + k) && (!joined.far.has(from + k) || (k >> 1) % 2)) line((s) => s.far + (kind === 'motorway' ? 2.9 : 0.6), 0.24, closed(false, before, from + k));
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
      if (isRound(this.rings, i - 0.5)) continue;
      const isDashed = isWide(kind) ? i % 4 === 0 : i % 2 === 0;
      if (isDashed && kind !== 'ramp') line((s) => s.lane, 0.15);
      if (isDashed && hasTwoHalves(a, b)) line((s) => s.middle - 4.4, 0.15);
      // A pillar never stands on a road.
      if (isDeck && i % 7 === 0 && b.high - b.low > 2 && !below.has(i) && !this.hasItselfBelow(i, (b.right - b.far) * 0.35 + 0.8)) {
        const { dx, dz } = spotAt(path, i);
        const [px, , pz] = b.at((b.right + b.far) / 2);
        mesh.box([px, b.low - 1, pz], [1.6, b.high - b.low, (b.right - b.far) * 0.7], [dx, dz], 'concrete');
      }
      if (a.isTunnel && b.isTunnel && i % 3) strip(() => -2.4, () => -1.9, 'light', tunnelHigh - 0.05);
      const isTown = !isWide(kind) && this.at(i).isTown;
      if (isTown && !isDeck && !b.isTunnel) {
        for (const [near, away] of [[(s: Section) => s.right, 3.2], [(s: Section) => s.far, -3.2]] as const) {
          if (joined[away > 0 ? 'right' : 'far'].has(i) || level[away > 0 ? 'right' : 'far'].has(i)) continue;
          for (const part of closed(away > 0, i - 1, i)) {
            strip((s) => Math.min(near(s), near(s) + away), (s) => Math.max(near(s), near(s) + away), 'paved', 0.13, part);
            const [p, q] = part.map((t) => a.at(near(a)).map((v, n) => v + (b.at(near(b))[n]! - v) * t)) as [number[], number[]];
            const up = (v: number[]) => [v[0]!, v[1]! + 0.13, v[2]!];
            mesh.quad(p, q, up(q), up(p), 'concrete');
          }
        }
      }
      if (a.isTunnel !== b.isTunnel) addMouth(mesh, a.isTunnel ? a : b, this.behind(a.isTunnel ? from + k - 1 : from + k, a.isTunnel ? -1 : 1).map(sectionAt), (x, z) => this.surfaceAt(x + x0, z + z0));
      if (!isDeck && !b.isTunnel && !isTown && i % 6 === 0 && kind !== 'street' && !joined.right.has(i) && !hasMouth(true, i)) {
        const { dx, dz } = spotAt(path, i);
        const [x, y, z] = b.at(b.right + 0.7);
        things.add('post', x, y - 0.2, z, Math.atan2(-dz, dx), 1, 1, 1, 0);
      }
      if (isTown && !b.isTunnel && i % 9 === 0 && !hasMouth(true, i)) {
        const { dx, dz } = spotAt(path, i);
        // Only on the right side, because the camera looks from the left.
        const [x, y, z] = b.at(b.right + 1.2);
        things.add('lamp', x, y, z, Math.atan2(-dz, dx), 1, 1, 1, chance(i, 1));
      }
    }

    for (const ring of this.rings) {
      if (ring.enter < from || ring.enter >= to) continue;
      const own = [ring.open, ring.close].map((i): Arm => { const { far, right } = this.edgesAt(i); return { left: placeAt(path, i, far), right: placeAt(path, i, right), high: this.heightAt(i), isOwn: true, tone: 'asphalt' }; });
      addRing(mesh, things, ring, [...own, ...lifted.arms.filter((a) => a.ring === ring).map(({ arm }) => arm)], this.heightAt(ring.enter), this.isTown(ring.enter), x0, z0);
    }
    for (const { mouth, y } of lifted.mouths) addOpening(mesh, mouth, y, this, path, placeAt, x0, z0);
    addRaised(mesh, lifted.parts.flatMap((p) => this.fitting(p) ?? []), this, x0, z0);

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
    const room = Uint8Array.from(heights, (_, k) => Number(!tunnel[k] && !this.isBridge(from + k) && lifted.above.every((at) => Math.abs(at - from - k) > 11)));
    return { from, x: x0, z: z0, mesh: mesh.build(), things: things.build(), heights, tunnel, room, kind, signs, lift: this.liftAlong(from, to), ...(ref && { ref }), ...(country && { country }) };
  }

  /** More land is known now. */
  landCame(): void {
    this.guessed.clear();
    this.guessedHeights.clear();
    this.guessedTunnels.clear();
  }

  /** Forgets what lies far behind the truck. */
  forget(before: number): void {
    for (const map of [this.heights, this.tunnels, this.profiles]) for (const i of map.keys()) if (i < before * pieceLength) map.delete(i);
    for (const map of [this.known]) for (const piece of map.keys()) if (piece < before) map.delete(piece);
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
