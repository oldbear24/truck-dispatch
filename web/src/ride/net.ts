import { armsOf, choose, partOf } from './choose';
import { cornerOf, createMouth, type Edge, type Mouth, outlineOf } from './mouths';
import { type Path, step } from './path';
import { type Arm, armOf, isAtRing, isSameArm, type Ring } from './round';
import type { Near } from './pieces';
import type { Box, Line, LineKind } from './tiles';

// All other roads near the way of the truck, as one net. The land is four times smaller than it is and the roads are not, so what lies side
// by side on the map would lie on top of each other here. This step finds out how each road stands to the own one, makes room for all of
// them, and lifts those that cross above. Only plain lines come out of it, and others draw them.

/** The road of the truck, as far as the others have to know it. */
export interface OwnRoad {
  /** Where its asphalt ends on the left, which is below 0, and on the right. */
  edgesAt: (sample: number) => { far: number; right: number };
  heightAt: (sample: number) => number;
  /** From 0 in flat land to 1 on the side of a mountain. */
  slopeAt: (sample: number) => number;
  /** The way crosses itself here at one height. */
  isKnot: (sample: number) => boolean;
  /** How far it is from its place on the map, because a hairpin bend needs more room. */
  movedAt: (sample: number) => number;
  isBridge: (sample: number) => boolean;
  /** Something small goes through below it, so the map has a bridge there, but the road does not rise. */
  hasPassage: (sample: number) => boolean;
  isTunnel: (sample: number) => boolean;
  /** Which line of the map it is. */
  lineAt: (sample: number) => Line | undefined;
  /** It has another half on its left. */
  isWide: (sample: number) => boolean;
  isTown: (sample: number) => boolean;
}

/** A line of the map that was cut at the edge of its tile knows the whole one. */
export interface NetLine extends Line { whole?: Line }

/** All other roads in a tile and some metres around it, as seen from above. */
export interface Net {
  ways: Strand[];
  /** Which points of which ways are at a junction. */
  links: ReadonlyMap<number, readonly [way: number, point: number][]>;
  mouths: Mouth[];
  rings: readonly Ring[];
  /** How many roads met at each junction on the map. */
  arms: ReadonlyMap<number, number>;
  /** Parts of two roads that touch each other: at the same height, or the first one on a bridge over the second one. */
  ties: ReadonlyMap<Strand, ReadonlyMap<number, readonly Touch[]>>;
  bridges: { upper: Touch; lower: Touch }[];
  /** Round places on the land where two ends meet in a bend, which would have a gap outside. */
  bends: { x: number; z: number; way: Strand; at: number }[];
  /** Metres of other roads near the own one: all of them, and those that found no room. */
  metres: { all: number; gone: number };
}

/** A part of a way between two of its points that is not on the land, with the height of both ends. */
export interface Raised { way: Strand; at: number; from: number; to: number; /** The land at both ends. */ low: number; end: number; /** It is a bridge over the own road. */ isDeck: boolean; /** Metres that are missing on its left or on its right, because the own road is there. */ slim?: [left: number, right: number] }

/** A point of a way. */
export interface Touch { way: number; at: number }

/** What rises above the land beside some samples of the own road. */
export interface Lifted { parts: Raised[]; /** The samples at which something crosses above. */ above: number[]
  /** Samples at which another road joins on the right or on the far side, so that the edge of the own one is open there. */
  joined: { right: Set<number>; far: Set<number> };
  /** Samples at which a road goes through below the own one, and metres beside it until the next lower road begins. */
  below: Set<number>;
  beside: { right: Map<number, number>; far: Map<number, number> };
  /** Samples at which an edge of the own road lies on another one at the same height. */
  level: { right: Set<number>; far: Set<number> };
  /** Roads that open into the own one, with their height. */
  mouths: { mouth: Mouth; y: number }[];
  /** The ends of roads at roundabouts. */
  arms: { ring: Ring; arm: Arm }[];
}

/** Metres between the two halves of a large road, and how slowly that changes. */
const [halvesApart, halvesTaper] = [1.8, 75];

/** Metres of asphalt. */
export const widths: Partial<Record<LineKind, number>> = { track: 2.6, rail: 4, street: 5, ramp: 4.6, road: 6.6, dual: 8.4, motorway: 10.4 };
const isCarRoad = (kind: LineKind) => kind !== 'track' && kind !== 'rail';

/** Beyond this distance to the own road, nothing is moved. */
const reach = 66;
/** Beyond this distance, nothing is looked at. Large roads need more, because they come down from a bridge slowly, and one sees it from far away. */
const seenTo = 230;
const seenToOf = (kind: LineKind) => (kind === 'motorway' || kind === 'dual' || kind === 'road' ? seenTo : 135);
/** Lines are cut into parts of this length near the own road. */
const part = 5;
/** Free ground between two roads side by side. */
const verge = 2.2;
/** A slip road gets narrower over this length, until it is gone in the own road. */
const taper = 56;
/** The same for a road with two halves that leaves the own one. */
const softly = 34;
/** Nobody is moved farther than this. */
const farthest = 40;
/** The lower side of a bridge above the road. The camera behind the truck has to fit under it, too. The bridge itself is this thick. */
export const [above, thick] = [7, 0.9];
/** The same over another road, where no camera has to pass. */
const aboveOthers = 5.5;
/** How steep roads lead up to a bridge, and to the own road. */
const [slope, steep] = [0.062, 0.068];
/** Two halves of a road have one height while they are not farther apart than this, and then each one gets its own over some metres. */
const [halvesNear, halvesFar] = [20, 34];
/** Metres that a road which joins lies lower than the own one, so that the own one is seen where both are. */
const under = 0.03;
/** A bridge goes on to the left until the camera, which looks from there, has free sight. */
const sight = 24;

const smooth = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

/** What a road meets at an end: the own one, or its bank, under which it goes through. */
type Meeting = 'own' | 'bank' | 'ring' | null;

/** Height of the own road between two samples. */
function heightOn(own: OwnRoad, sample: number): number {
  const i = Math.floor(sample);
  const low = own.heightAt(i);
  return low + (own.heightAt(i + 1) - low) * (sample - i);
}

/** The lowest height of the own road under the whole width of another one. */
function lowOn(own: OwnRoad, sample: number, width: number): number {
  const reach = width / 2 / step + 0.5;
  return Math.min(heightOn(own, sample - reach), heightOn(own, sample), heightOn(own, sample + reach));
}

/** One line of the map between two places where it meets the own road, or its ends. */
export interface Strand {
  kind: LineKind;
  width: number;
  /** The line of the map that each point comes from. */
  from: NetLine[];
  x: number[];
  z: number[];
  /** The number of the junction, or -1 for a point between two. */
  node: number[];
  /** The closest sample with a fraction, metres to its right, and how much the line is turned against the own road, from 0 to 1. */
  sample: number[];
  side: number[];
  turn: number[];
  /** Metres from its first point. */
  along: number[];
  /** What it meets at its ends. */
  start: Meeting;
  end: Meeting;
  /** It joins or leaves there at a small angle, and becomes a part of the own road. */
  slips: { start: boolean; end: boolean };
  /** Points at which it crosses the own road on another level. */
  over: number[];
  under: number[];
  /** Which lines of each part are missing, because another road goes on there: 1 for the left edge, 2 for the right one, 4 for the middle. */
  bare: Uint8Array;
  /** Points in a town. */
  isTown: Uint8Array;
  /** Where its ends reached the own road, if it opens into it there. */
  edges: { start: Edge | null; end: Edge | null };
  /** It is half of a larger road, and was moved to make room for the other one. */
  /** Metres that its first and its last point are wider on each side. */
  flares: [number, number];
  /** Where those who come to its first and its last point stop: metres from there, or 0 if nobody has to. */
  stops: [number, number];
  isHalf: boolean;
  /** Parts that lie inside a larger road, where nobody sees them. */
  hidden: Uint8Array;
  /** Metres beside each part, on its left and on its right, until the next road begins. */
  free: [left: Float32Array, right: Float32Array];
  /** How far each point was moved away from the own road, until the roads are cut again. */
  moved?: Float64Array;
}

/** Finds and numbers the places where lines meet. The map rounds, so two points that are very close are the same one. */
class Nodes {
  private squares = new Map<string, { id: number; x: number; z: number }[]>();
  private last = 0;
  constructor(private tolerance = 0.45) {}

  at(x: number, z: number): number {
    const [a, b] = [Math.floor(x), Math.floor(z)];
    for (let i = a - 1; i <= a + 1; i++) for (let k = b - 1; k <= b + 1; k++) for (const n of this.squares.get(`${i} ${k}`) ?? []) if (Math.hypot(n.x - x, n.z - z) < this.tolerance) return n.id;
    const key = `${a} ${b}`;
    const all = this.squares.get(key);
    const node = { id: this.last++, x, z };
    if (all) all.push(node);
    else this.squares.set(key, [node]);
    return node.id;
  }
}

/** Where a place is as seen from the own road. Null if it is far away. */
function seenFrom({ x, z, count }: Path, near: Near, px: number, pz: number, most: number): { sample: number; side: number; dx: number; dz: number } | null {
  const at = near.closest(px, pz, most);
  if (at < 0) return null;
  // Between which two samples it is, so that the values change evenly
  let found = { sample: at, side: Infinity, dx: 0, dz: 1 };
  for (const i of [at - 1, at]) {
    if (i < 0 || i + 1 >= count) continue;
    const [wx, wz] = [x[i + 1]! - x[i]!, z[i + 1]! - z[i]!];
    const long = Math.hypot(wx, wz) || 1;
    const t = Math.max(0, Math.min(1, ((px - x[i]!) * wx + (pz - z[i]!) * wz) / (long * long)));
    const [ox, oz] = [px - x[i]! - wx * t, pz - z[i]! - wz * t];
    const away = Math.hypot(ox, oz);
    if (away < Math.abs(found.side)) found = { sample: i + t, side: away * (wx * oz - wz * ox < 0 ? -1 : 1), dx: wx / long, dz: wz / long };
  }
  return found.side === Infinity ? null : found;
}

/** A place beside the own road. */
export function placeAt({ x, z, count }: Path, sample: number, side: number): [number, number] {
  const i = Math.max(0, Math.min(count - 2, Math.floor(sample)));
  const t = sample - i;
  // The direction turns evenly between two samples, or roads beside a bend would have corners.
  const way = (k: number): [number, number] => {
    const [a, b] = [Math.max(0, k - 1), Math.min(count - 1, k + 1)];
    const [wx, wz] = [x[b]! - x[a]!, z[b]! - z[a]!];
    const long = Math.hypot(wx, wz) || 1;
    return [wx / long, wz / long];
  };
  const [a, b] = [way(i), way(i + 1)];
  const [dx, dz] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const long = Math.hypot(dx, dz) || 1;
  return [x[i]! + (x[i + 1]! - x[i]!) * t - (dz / long) * side, z[i]! + (z[i + 1]! - z[i]!) * t + (dx / long) * side];
}

/** Everything about the other roads in a box. `lines` holds the lines of all tiles there, each cut at the edge of its tile. */
export function createNet(lines: readonly NetLine[], path: Path, near: Near, own: OwnRoad, isWater: (x: number, z: number) => boolean = () => false, rings: readonly Ring[] = []): Net {
  const nodes = new Nodes();
  const metres = { all: 0, gone: 0 };
  const known = lines.filter((l) => widths[l.kind] && !l.isTunnel && l.points.length >= 4 && l.points.every(Number.isFinite));
  const strands = chain(known, nodes).map((chained) => strandOf(chained, path, near, nodes));
  partHalves(strands);
  const look = (s: Strand, i: number) => {
    if (s.sample[i]! < 0) return;
    const seen = seenFrom(path, near, s.x[i]!, s.z[i]!, seenTo + 40);
    if (seen) [s.sample[i], s.side[i]] = [seen.sample, seen.side];
  };
  for (const s of strands) if (s.isHalf) s.x.forEach((_, i) => look(s, i));

  const arms = armsOf(strands.map((way) => ({ way, from: 0, to: way.x.length - 1 })));

  // What belongs to the own road is not drawn again. The places where others meet it are remembered.
  const ownNodes = new Set<number>();
  const isOwn = strands.map((s) => s.x.map((_, i) => {
    const is = isOwnPart(s, i, own) || isAtRing(rings, s.x[i]!, s.z[i]!) !== undefined;
    if (is && s.node[i]! >= 0) ownNodes.add(s.node[i]!);
    return is;
  }));
  const parts = strands.flatMap((s, k) => cutAtOwn(s, isOwn[k]!, ownNodes, own, arms));
  if (rings.length) oneArmEach(parts, rings, arms);
  let ways = makeRoom(parts.filter((s) => s.x.length > 1).filter((s) => !isInside(s, own) && !isLoop(s, own) && !isBow(s, arms)), path, own, metres).filter((s) => s.x.length > 1);
  for (const [s, i] of [...keepTogether(ways, own, path), ...soften(ways)]) look(s, i);
  ways = choose(ways, own, isWater, arms);
  for (const s of ways) {
    for (const atStart of [true, false]) if ((atStart ? s.start : s.end) && (atStart ? s.start : s.end) !== 'ring') {
      if (atStart ? s.slips.start : s.slips.end) endInLane(s, own, path, atStart);
      else {
        straighten(s, own, atStart, ways);
        endAtEdge(s, own, path, atStart);
        makeCorners(s, own, atStart);
      }
    }
  }
  const links = new Map<number, [number, number][]>();
  ways.forEach((s, n) => s.node.forEach((id, i) => {
    if (id < 0) return;
    const list = links.get(id);
    if (list) list.push([n, i]);
    else links.set(id, [[n, i]]);
  }));
  // A road has the same kerb from one end to the other.
  for (const s of ways) { const seen = s.sample.filter((v) => v >= 0); s.isTown = new Uint8Array(s.x.length).fill(Number(seen.filter((v) => own.isTown(Math.round(v))).length * 2 > seen.length)); }
  const mouths = ways.flatMap((s) => [true, false].flatMap((atStart) => { const edge = atStart ? s.edges.start : s.edges.end; return edge ? [createMouth(s, atStart, edge, own, (sample, side) => placeAt(path, sample, side))] : []; }));
  clearJunctions(ways, mouths);
  const bends = roundCorners(ways, links);
  return { ways, links, mouths, bends, ...touches(ways, links), rings, arms, metres };
}

/** Some lines one after the other, with the points of all of them. */
interface Chained { kind: LineKind; points: number[]; from: NetLine[] }

/** The map cuts a road wherever something about it changes, such as at both ends of a bridge. Here they become long ones again. */
function chain(lines: readonly NetLine[], nodes: Nodes): Chained[] {
  interface End { line: number; isStart: boolean; dx: number; dz: number }
  const ends = new Map<number, End[]>();
  const passes = new Map<number, number>();
  lines.forEach(({ points }, line) => {
    const last = points.length - 2;
    for (let i = 2; i < last; i += 2) { const n = nodes.at(points[i]!, points[i + 1]!); passes.set(n, (passes.get(n) ?? 0) + 1); }
    for (const isStart of [true, false]) {
      const [i, k] = isStart ? [0, 2] : [last, last - 2];
      const long = Math.hypot(points[k]! - points[i]!, points[k + 1]! - points[i + 1]!) || 1;
      const n = nodes.at(points[i]!, points[i + 1]!);
      const end = { line, isStart, dx: (points[k]! - points[i]!) / long, dz: (points[k + 1]! - points[i + 1]!) / long };
      const list = ends.get(n);
      if (list) list.push(end);
      else ends.set(n, [end]);
    }
  });
  const next = new Map<string, End>();
  const keyOf = ({ line, isStart }: Pick<End, 'line' | 'isStart'>) => `${line} ${isStart}`;
  for (const [n, list] of ends) {
    const isPlain = list.length === 2 && !passes.get(n);
    const pairs = list.flatMap((a, i) => list.slice(i + 1).flatMap((b) => {
      const [p, q] = [lines[a.line]!, lines[b.line]!];
      const isLike = p.kind === q.kind || (isPlain && isCarRoad(p.kind) && isCarRoad(q.kind));
      const straight = -(a.dx * b.dx + a.dz * b.dz);
      return a.line !== b.line && isLike && straight > (isPlain ? -0.2 : 0.75) ? [{ a, b, good: straight + (p.ref === q.ref ? 0.2 : 0) }] : [];
    })).sort((p, q) => q.good - p.good);
    for (const { a, b } of pairs) if (!next.has(keyOf(a)) && !next.has(keyOf(b))) {
      next.set(keyOf(a), b);
      next.set(keyOf(b), a);
    }
  }
  const used = new Set<number>();
  const all: Chained[] = [];
  lines.forEach((_, first) => {
    if (used.has(first)) return;
    // Back to where it begins, and then along it
    let at: Pick<End, 'line' | 'isStart'> = { line: first, isStart: true };
    for (let count = 0; count < lines.length; count++) {
      const before = next.get(keyOf(at));
      if (!before || before.line === first) break;
      at = { line: before.line, isStart: !before.isStart };
    }
    const made: Chained = { kind: 'track', points: [], from: [] };
    const long = new Map<LineKind, number>();
    for (let to: Pick<End, 'line' | 'isStart'> | undefined = at; to && !used.has(to.line);) {
      used.add(to.line);
      const line: NetLine = lines[to.line]!;
      const count = line.points.length / 2;
      for (let i = 0; i < count; i++) {
        const k = to.isStart ? i : count - 1 - i;
        if (i === 0 && made.points.length) continue;
        made.points.push(line.points[k * 2]!, line.points[k * 2 + 1]!);
        made.from.push(line);
        if (i) long.set(line.kind, (long.get(line.kind) ?? 0) + Math.hypot(line.points[k * 2]! - made.points.at(-4)!, line.points[k * 2 + 1]! - made.points.at(-3)!));
      }
      to = next.get(keyOf({ line: to.line, isStart: !to.isStart }));
    }
    made.kind = [...long].sort((a, b) => b[1] - a[1])[0]?.[0] ?? lines[first]!.kind;
    all.push(made);
  });
  return all;
}

function strandOf({ points, kind, from }: Chained, path: Path, near: Near, nodes: Nodes): Strand {
  const s: Strand = { kind, width: widths[kind]!, from: [], x: [], z: [], node: [], sample: [], side: [], turn: [], along: [], start: null, end: null, slips: { start: false, end: false }, over: [], under: [], bare: new Uint8Array(0), isTown: new Uint8Array(0), edges: { start: null, end: null }, flares: [0, 0], stops: [0, 0], isHalf: false, free: [new Float32Array(0), new Float32Array(0)], hidden: new Uint8Array(0) };
  const [xs, zs] = [points.filter((_, i) => i % 2 === 0), points.filter((_, i) => i % 2)];
  const box: Box = [xs.reduce((a, b) => Math.min(a, b)), zs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b)), zs.reduce((a, b) => Math.max(a, b))];
  const most = seenToOf(kind);
  const isNear = near.within(box, most).length > 0;
  let along = 0;
  const add = (x: number, z: number, node: number, dx: number, dz: number, line: NetLine) => {
    s.from.push(line);
    const seen = isNear ? seenFrom(path, near, x, z, most) : null;
    s.x.push(x);
    s.z.push(z);
    s.node.push(node);
    s.sample.push(seen ? seen.sample : -1);
    s.side.push(seen ? seen.side : Infinity);
    s.turn.push(seen ? Math.abs(seen.dx * dz - seen.dz * dx) : 1);
    s.along.push(along);
  };
  for (let i = 0; i < points.length; i += 2) {
    const [x, z] = [points[i]!, points[i + 1]!];
    const k = Math.min(points.length - 2, i + 2);
    const j = k === i ? i - 2 : i;
    const [wx, wz] = [points[(k === i ? i : k)]! - points[j]!, points[(k === i ? i : k) + 1]! - points[j + 1]!];
    const long = Math.hypot(wx, wz) || 1;
    // At a corner, the direction is the mean of both sides.
    let [dx, dz] = [wx / long, wz / long];
    if (i > 0 && k !== i) {
      const [bx, bz] = [x - points[i - 2]!, z - points[i - 1]!];
      const before = Math.hypot(bx, bz) || 1;
      [dx, dz] = [dx + bx / before, dz + bz / before];
      const both = Math.hypot(dx, dz) || 1;
      [dx, dz] = [dx / both, dz / both];
    }
    add(x, z, nodes.at(x, z), dx, dz, from[i / 2]!);
    if (k === i) break;
    const count = isNear ? Math.max(1, Math.ceil(long / part)) : 1;
    for (let n = 1; n < count; n++) {
      along += long / count;
      add(x + (wx * n) / count, z + (wz * n) / count, -1, wx / long, wz / long, from[i / 2 + 1]!);
    }
    along += long / count;
  }
  return s;
}

/** Both halves of another motorway are so close on the map that they would lie on each other. Each one moves away from the other. */
function partHalves(strands: readonly Strand[]): void {
  const wide = strands.filter((s) => s.kind === 'motorway' || s.kind === 'dual' || s.kind === 'road');
  if (wide.length < 2) return;
  const size = 24;
  const squares = new Map<string, { s: Strand; i: number }[]>();
  for (const s of wide) for (let i = 1; i < s.x.length; i++) {
    const [ax, az, bx, bz] = [s.x[i - 1]!, s.z[i - 1]!, s.x[i]!, s.z[i]!];
    for (let a = Math.floor(Math.min(ax, bx) / size); a <= Math.floor(Math.max(ax, bx) / size); a++) for (let b = Math.floor(Math.min(az, bz) / size); b <= Math.floor(Math.max(az, bz) / size); b++) {
      const key = `${a} ${b}`;
      const list = squares.get(key);
      if (list) list.push({ s, i });
      else squares.set(key, [{ s, i }]);
    }
  }
  const all = wide.map((s) => {
    const push = s.x.map((x, i) => {
      const z = s.z[i]!;
      const [p, q] = [Math.max(0, i - 1), Math.min(s.x.length - 1, i + 1)];
      const long = Math.hypot(s.x[q]! - s.x[p]!, s.z[q]! - s.z[p]!) || 1;
      const [dx, dz] = [(s.x[q]! - s.x[p]!) / long, (s.z[q]! - s.z[p]!) / long];
      const needs = s.width + halvesApart;
      let best = needs;
      let side = 0;
      const [a, b] = [Math.floor(x / size), Math.floor(z / size)];
      for (let m = a - 1; m <= a + 1; m++) for (let n = b - 1; n <= b + 1; n++) for (const { s: other, i: k } of squares.get(`${m} ${n}`) ?? []) {
        if (other === s || other.kind !== s.kind || other.from[k]!.ref !== s.from[i]!.ref) continue;
        const [ax, az] = [other.x[k - 1]!, other.z[k - 1]!];
        const [wx, wz] = [other.x[k]! - ax, other.z[k]! - az];
        const l = Math.hypot(wx, wz) || 1;
        if (Math.abs((wx * dz - wz * dx) / l) > 0.3) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * wx + (z - az) * wz) / (l * l)));
        const [ox, oz] = [ax + wx * t - x, az + wz * t - z];
        const away = Math.hypot(ox, oz);
        if (away > 0.8 && away < best) [best, side] = [away, dx * oz - dz * ox > 0 ? 1 : -1];
      }
      return ((needs - best) / 2) * side;
    });
    // The distance changes slowly, so that nothing gets narrower in front of a bridge.
    const last = s.along.at(-1)!;
    const held = push.map((own, i) => {
      let most = own;
      for (const way of [-1, 1]) for (let k = i + way; k >= 0 && k < push.length; k += way) {
        const away = Math.abs(s.along[k]! - s.along[i]!);
        if (away > halvesTaper) break;
        const there = push[k]! * smooth(1 - away / halvesTaper);
        if (Math.abs(there) > Math.abs(most)) most = there;
      }
      return most;
    });
    return { s, held: held.map((_, i) => mean(held, i, 4, (v) => v)), last };
  });
  // Where both halves become one road, they come together again.
  const ends = new Map<number, number>();
  for (const { s } of all) for (const i of [0, s.x.length - 1]) if (s.node[i]! >= 0) ends.set(s.node[i]!, (ends.get(s.node[i]!) ?? 0) + 1);
  for (const { s, held, last } of all) {
    const [isStart, isEnd] = [0, s.x.length - 1].map((i) => (ends.get(s.node[i]!) ?? 0) > 1);
    const [x, z] = [s.x.slice(), s.z.slice()];
    held.forEach((v, i) => {
      const share = Math.min(isStart ? smooth(s.along[i]! / 45) : 1, isEnd ? smooth((last - s.along[i]!) / 45) : 1);
      if (Math.abs(v * share) < 0.02) return;
      const [p, q] = [Math.max(0, i - 2), Math.min(x.length - 1, i + 2)];
      const long = Math.hypot(x[q]! - x[p]!, z[q]! - z[p]!) || 1;
      s.x[i] = x[i]! + ((z[q]! - z[p]!) / long) * v * share;
      s.z[i] = z[i]! - ((x[q]! - x[p]!) / long) * v * share;
      s.isHalf = true;
    });
  }
}

function mean<T>(all: readonly T[], at: number, around: number, of: (v: T) => number): number {
  let [sum, count] = [0, 0];
  for (let k = Math.max(0, at - around); k <= Math.min(all.length - 1, at + around); k++) {
    sum += of(all[k]!);
    count++;
  }
  return sum / count;
}

/** Metres over which a slope changes. */
const curve = 15;
/** Between two bridges that are not farther apart than this, a road stays up. */
const stayUp = 260;
/** A bridge that needs a steeper way up than this does not fit there. The way in the ride is shorter than the real one, so slip roads have to be steeper. */
const tooSteep = { road: 0.13, ramp: 0.17 };

/**
 * Draws a line of heights through some points that has no corners. The weights tell how much it has to keep to each point. It bends as little
 * as it can, so it is found as the best line of all, from one system of equations with five diagonals.
 */
export function curved(along: readonly number[], heights: Float64Array, weights: Float64Array): Float64Array {
  const count = heights.length;
  if (count < 3) return heights;
  const [a, b, c, y] = [Float64Array.from(weights), new Float64Array(count), new Float64Array(count), heights.map((v, i) => v * weights[i]!)];
  for (let i = 1; i + 1 < count; i++) {
    const [p, q] = [Math.max(1, along[i]! - along[i - 1]!), Math.max(1, along[i + 1]! - along[i]!)];
    const by = curve ** 4 / 4.5;
    const [u, v, w] = [2 / (p * (p + q)), -2 / (p * q), 2 / (q * (p + q))].map((t) => t * Math.sqrt(by * ((p + q) / 2))) as [number, number, number];
    a[i - 1]! += u * u;
    a[i]! += v * v;
    a[i + 1]! += w * w;
    b[i - 1]! += u * v;
    b[i]! += v * w;
    c[i - 1]! += u * w;
  }
  for (let i = 0; i < count; i++) {
    if (i + 1 < count) {
      const f = b[i]! / a[i]!;
      a[i + 1]! -= f * b[i]!;
      if (i + 2 < count) b[i + 1]! -= f * c[i]!;
      y[i + 1]! -= f * y[i]!;
    }
    if (i + 2 < count) {
      const f = c[i]! / a[i]!;
      a[i + 2]! -= f * c[i]!;
      y[i + 2]! -= f * y[i]!;
    }
  }
  for (let i = count - 1; i >= 0; i--) y[i] = (y[i]! - (i + 1 < count ? b[i]! * y[i + 1]! : 0) - (i + 2 < count ? c[i]! * y[i + 2]! : 0)) / a[i]!;
  return y;
}

/** For each point of a half, the closest place on the other one, and how much both have the same height there, from 0 to 1. */
type Twins = Map<Strand, ({ way: number; at: number; t: number; share: number } | undefined)[]>;

function twinsOf(ways: readonly Strand[]): Twins {
  const twins: Twins = new Map();
  const halves = ways.flatMap((s, n) => (s.isHalf ? [{ s, n }] : []));
  for (const { s } of halves) twins.set(s, s.x.map((x, i) => {
    if (s.sample[i]! < 0) return undefined;
    const z = s.z[i]!;
    const [a, b] = [Math.max(0, i - 1), Math.min(s.x.length - 1, i + 1)];
    const [dx, dz] = [s.x[b]! - s.x[a]!, s.z[b]! - s.z[a]!];
    const long = Math.hypot(dx, dz) || 1;
    let best = halvesFar;
    let found: { way: number; at: number; t: number; share: number } | undefined;
    for (const { s: o, n: way } of halves) {
      if (o === s || o.kind !== s.kind) continue;
      for (let k = 0; k + 1 < o.x.length; k++) {
        if (o.sample[k]! < 0 || o.sample[k + 1]! < 0 || Math.abs(o.x[k]! - x) > 60 || Math.abs(o.z[k]! - z) > 60) continue;
        const [ox, oz] = [o.x[k + 1]! - o.x[k]!, o.z[k + 1]! - o.z[k]!];
        const l = Math.hypot(ox, oz) || 1;
        if (Math.abs(ox * dx + oz * dz) / l / long < 0.9) continue;
        const t = ((x - o.x[k]!) * ox + (z - o.z[k]!) * oz) / l / l;
        if (t < -0.05 || t > 1.05) continue;
        const away = Math.hypot(o.x[k]! + ox * t - x, o.z[k]! + oz * t - z) - (s.width + o.width) / 2;
        if (away >= best) continue;
        // At the end of the other one, the height changes slowly.
        const toEnd = Math.min(o.start ? o.along[k]! : Infinity, o.end ? o.along.at(-1)! - o.along[k]! : Infinity);
        best = away;
        found = { way, at: k, t: Math.max(0, Math.min(1, t)), share: smooth((halvesFar - away) / (halvesFar - halvesNear)) * smooth(toEnd / 60) };
      }
    }
    return found;
  }));
  return twins;
}

/** Whether a point of a line is the own road, or its other half. */
function isOwnPart({ from, kind, sample, side, turn }: Strand, i: number, own: OwnRoad): boolean {
  const line = from[i]!;
  if (sample[i]! < 0 || turn[i]! > 0.5 || !isCarRoad(kind)) return false;
  const [at, away] = [Math.round(sample[i]!), side[i]!];
  if (Math.abs(away) < 1.1) return true;
  if (Math.abs(away) < 7 + own.movedAt(at)) for (let k = -6; k <= 6; k += 2) if (own.lineAt(at + k) === (line.whole ?? line)) return true;
  return away < 0 && away > Math.max(-9.5, own.edgesAt(at).far - 1) && own.isWide(at) && (kind === 'motorway' || own.lineAt(at)?.kind === kind) && line.ref === own.lineAt(at)?.ref;
}

/** Cuts a line where it is the own road, where it meets it, and where it crosses it without a bridge. */
function cutAtOwn(s: Strand, isOwn: readonly boolean[], ownNodes: ReadonlySet<number>, own: OwnRoad, arms: ReadonlyMap<number, number>): Strand[] {
  const last = s.x.length - 1;
  const parts: Strand[] = [];
  let from = 0;
  let start: Meeting = null;
  const cut = (to: number, end: Meeting) => {
    if (to > from) {
      const some = <T>(all: readonly T[]) => all.slice(from, to + 1);
      const offset = s.along[from]!;
      const inside = (all: readonly number[]) => all.filter((i) => i >= from && i <= to).map((i) => i - from);
      parts.push({ ...s, from: some(s.from), x: some(s.x), z: some(s.z), node: some(s.node), sample: some(s.sample), side: some(s.side), turn: some(s.turn), along: some(s.along).map((v) => v - offset), start, end, slips: { start: false, end: false }, over: inside(s.over), under: inside(s.under), bare: new Uint8Array(0), isTown: new Uint8Array(0), edges: { start: null, end: null }, flares: [0, 0], stops: [0, 0] });
    }
  };
  /** The own road is so close that no bridge could come down before it, as in the loops of a large junction. */
  const tight = s.kind === 'motorway' || s.kind === 'dual' || s.kind === 'road' ? 32 : 34;
  const isTight = (i: number) => {
    for (const way of [-1, 1]) for (let k = i + way; k >= 0 && k <= last && Math.abs(s.along[k]! - s.along[i]!) < tight; k += way) if (isOwn[k] || (s.node[k]! >= 0 && ownNodes.has(s.node[k]!))) return true;
    return false;
  };
  const isLevel = (i: number) => {
    // A bridge is often only a short part of the line, so its neighbours count, too.
    const at = Math.round(s.sample[i]!);
    if (own.isBridge(at)) return 'under';
    for (let k = Math.max(from, i - 2); k <= Math.min(last, i + 2); k++) if (s.from[k]!.isBridge) return 'over';
    return own.isTunnel(at) ? 'over' : own.hasPassage(at) ? 'bank' : null;
  };
  /** The map rounds, so a road can end on the own one without a common point. */
  const endsIn = (i: number): Meeting => {
    if (s.sample[i]! < 0 || isOwn[i] || !isCarRoad(s.kind) || (arms.get(s.node[i]!) ?? 0) > 1) return null;
    const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
    return s.side[i]! < right + 1.5 && s.side[i]! > far - 1.5 && isLevel(i) === null ? 'own' : null;
  };
  start = endsIn(0);
  for (let i = 0; i <= last; i++) {
    if (isOwn[i]) {
      if (i > from && !isOwn[i - 1]) cut(i, 'own');
      from = i;
      start = 'own';
      continue;
    }
    const isMet = s.node[i]! >= 0 && ownNodes.has(s.node[i]!);
    if (isMet) {
      if (i > from) cut(i, 'own');
      from = i;
      start = 'own';
      continue;
    }
    // Without a point where both meet: on another level, or a junction that the map has rounded away
    const k = i - 1;
    if (k < from || s.sample[i]! < 0 || s.sample[k]! < 0 || s.side[i]! > 0 === s.side[k]! > 0 || Math.abs(s.side[i]! - s.side[k]!) > 2.5 * part) continue;
    const level = isLevel(i) ?? isLevel(k);
    if (level === 'over' && !isTight(i)) s.over.push(i);
    else if (level === 'under') s.under.push(i);
    else {
      const meeting: Meeting = level === 'bank' ? 'bank' : 'own';
      cut(k, meeting);
      from = i;
      start = meeting;
    }
  }
  cut(last, endsIn(last));
  return parts;
}

/** A short piece that never leaves the asphalt of the own road. */
function isInside(s: Strand, own: OwnRoad): boolean {
  return s.x.every((_, i) => {
    if (s.sample[i]! < 0) return false;
    const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
    return s.side[i]! < right + 0.6 && s.side[i]! > far - 0.6;
  });
}

/** A small bow that leaves the own road and comes right back to it. In a hairpin bend, it would lie half on the own road. */
function isBow(s: Strand, arms: Net['arms']): boolean {
  const last = s.x.length - 1;
  if (!s.start || !s.end || s.start === 'ring' || s.end === 'ring' || s.isHalf || !isCarRoad(s.kind)) return false;
  let long = 0;
  for (let i = 0; i <= last; i++) {
    if (s.sample[i]! < 0 || Math.abs(s.side[i]!) > 20 || (s.node[i]! >= 0 && i > 0 && i < last && (arms.get(s.node[i]!) ?? 0) > 2)) return false;
    if (i) long += Math.hypot(s.x[i]! - s.x[i - 1]!, s.z[i]! - s.z[i - 1]!);
  }
  return long < 60 && Math.abs(s.sample[0]! - s.sample[last]!) < 14;
}

/** A short street that leaves the own one and comes back at once. The own road is drawn wider than it is, and there is no place between both. */
function isLoop(s: Strand, own: OwnRoad): boolean {
  return s.start === 'own' && s.end === 'own' && s.kind !== 'motorway' && s.along.at(-1)! < 90 && s.x.every((_, i) => {
    if (s.sample[i]! < 0) return false;
    const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
    return s.side[i]! < right + 9 && s.side[i]! > far - 9;
  });
}

const isInRing = (ring: readonly number[], x: number, z: number): boolean => {
  let is = false;
  for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) {
    const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[k]!, ring[k + 1]!];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) is = !is;
  }
  return is;
};

/** Where two roads touch, the first one of these decides. */
const order: LineKind[] = ['motorway', 'dual', 'road', 'ramp', 'street', 'rail', 'track'];
const isFirst = (ways: readonly Strand[], n: number, m: number) => { const [a, b] = [order.indexOf(ways[n]!.kind), order.indexOf(ways[m]!.kind)]; return a < b || (a === b && n < m); };

/** Metres that a bank can be wide. */
const widestBank = 14;

/** Finds out where roads touch each other, and how much room there is beside them. */
function touches(ways: readonly Strand[], links: Net['links']): Pick<Net, 'ties' | 'bridges'> {
  const cell = 18;
  const cells = new Map<number, [way: number, at: number][]>();
  const keyOf = (x: number, z: number) => Math.floor(x / cell) * 100_003 + Math.floor(z / cell);
  ways.forEach((s, n) => {
    for (let i = 0; i + 1 < s.x.length; i++) {
      if (s.sample[i]! < 0) continue;
      const key = keyOf((s.x[i]! + s.x[i + 1]!) / 2, (s.z[i]! + s.z[i + 1]!) / 2);
      const list = cells.get(key);
      if (list) list.push([n, i]);
      else cells.set(key, [[n, i]]);
    }
  });
  const ties = new Map<Strand, Map<number, Touch[]>>();
  const bridges: Net['bridges'] = [];
  /** Two parts that touch: 1 if the first one is on a bridge there, -1 if the second one is, and 0 if neither is. */
  interface Contact { n: number; i: number; m: number; k: number; is: number }
  const contacts: Contact[] = [];
  const isBridge = (s: Strand, i: number) => Boolean(s.from[i]!.isBridge || s.from[Math.min(s.from.length - 1, i + 1)]!.isBridge);
  /** Both lead to a junction that is close, so they are at the same height. */
  const isJoined = (n: number, i: number, m: number, k: number) => {
    const [s, o] = [ways[n]!, ways[m]!];
    for (let j = Math.max(0, i - 4); j <= Math.min(s.x.length - 1, i + 5); j++) if (s.node[j]! >= 0 && (links.get(s.node[j]!) ?? []).some(([w, at]) => w === m && Math.abs(at - k) < 6 && Math.abs(o.along[at]! - o.along[k]!) < 26)) return true;
    return false;
  };
  ways.forEach((s, n) => {
    s.hidden = new Uint8Array(s.x.length);
    s.free = [new Float32Array(s.x.length).fill(widestBank), new Float32Array(s.x.length).fill(widestBank)];
    for (let i = 0; i + 1 < s.x.length; i++) {
      if (s.sample[i]! < 0) continue;
      const [ax, az, bx, bz] = [s.x[i]!, s.z[i]!, s.x[i + 1]!, s.z[i + 1]!];
      const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
      const long = Math.hypot(bx - ax, bz - az) || 1;
      const [nx, nz] = [-(bz - az) / long, (bx - ax) / long];
      for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const [m, k] of cells.get(keyOf(mx + u * cell, mz + v * cell)) ?? []) {
        if (m === n && Math.abs(k - i) < 6) continue;
        const o = ways[m]!;
        const [cx, cz, dx, dz] = [o.x[k]!, o.z[k]!, o.x[k + 1]! - o.x[k]!, o.z[k + 1]! - o.z[k]!];
        const square = dx * dx + dz * dz || 1;
        /** Metres from a place to the asphalt of the other one. */
        const away = (x: number, z: number) => { const t = Math.max(0, Math.min(1, ((x - cx) * dx + (z - cz) * dz) / square)); return Math.hypot(cx + dx * t - x, cz + dz * t - z) - o.width / 2; };
        const middle = away(mx, mz);
        if (middle > s.width / 2 + widestBank) continue;
        if (middle < s.width / 2) {
          const across = Math.abs((bx - ax) * dz - (bz - az) * dx) / (long * Math.sqrt(square));
          // A railway yard has hundreds of tracks beside each other, and they all lie on the land.
          if (n !== m && (isCarRoad(s.kind) || isCarRoad(o.kind))) contacts.push({ n, i, m, k, is: isBridge(s, i) === isBridge(o, k) || across < 0.25 || isJoined(n, i, m, k) ? 0 : isBridge(s, i) ? 1 : -1 });
          if (isFirst(ways, m, n) && isCarRoad(o.kind)) {
            // Where it only crosses, its middle is enough. Beside the other one, all of it has to be inside.
            const inside = across > 0.5 ? -0.3 : -s.width / 2;
            if (away(ax, az) < inside && away(bx, bz) < inside) s.hidden[i] = 1;
          }
        }
        for (const [side, free] of [[-1, s.free[0]], [1, s.free[1]]] as const) for (let far = 0; far < free[i]!; far += 0.7) {
          const out = side * (s.width / 2 + far);
          if (away(mx + nx * out, mz + nz * out) < 0.2) { free[i] = far; break; }
        }
      }
    }
  });
  // A bridge is longer than its line on the map, so everything that touches there belongs to it.
  const pairs = new Map<number, Contact[]>();
  for (const c of contacts) {
    const key = c.n * 10_007 + c.m;
    const list = pairs.get(key);
    if (list) list.push(c);
    else pairs.set(key, [c]);
  }
  for (const list of pairs.values()) { const sure = list.filter((c) => c.is); for (const c of list) {
    const { along } = ways[c.n]!;
    const is = c.is || sure.find((d) => Math.abs(along[d.i]! - along[c.i]!) < 32 && Math.abs(ways[c.m]!.along[d.k]! - ways[c.m]!.along[c.k]!) < 32)?.is || 0;
    if (is && !isJoined(c.n, c.i, c.m, c.k)) {
      if (is < 0) continue;
      let isLevel = false;
      const [s, o] = [ways[c.n]!, ways[c.m]!];
      const toOwnRoad = (w: Strand, i: number) => Math.min(w.start === 'own' ? w.along[i]! : Infinity, w.end === 'own' ? w.along.at(-1)! - w.along[i]! : Infinity);
      // So close to the own road, nothing can rise over a railway. The rails go through below the asphalt, where nobody sees them.
      if (toOwnRoad(s, c.i) < 50 && !isCarRoad(o.kind)) continue;
      else if (toOwnRoad(s, c.i) < 50 && toOwnRoad(o, c.k) < 60) isLevel = true;
      else bridges.push({ upper: { way: c.n, at: c.i }, lower: { way: c.m, at: c.k } });
      if (!isLevel) continue;
    }
    const s = ways[c.n]!;
    let of = ties.get(s);
    if (!of) ties.set(s, of = new Map());
    const at = of.get(c.i);
    if (at) at.push({ way: c.m, at: c.k });
    else of.set(c.i, [{ way: c.m, at: c.k }]);
  } }
  return { ties, bridges };
}

/** Which way a road leads away from one of its ends. */
const awayFrom = (s: Strand, i: number): [number, number] => {
  const k = i === 0 ? Math.min(2, s.x.length - 1) : Math.max(0, i - 2);
  const [dx, dz] = [s.x[k]! - s.x[i]!, s.z[k]! - s.z[i]!];
  const long = Math.hypot(dx, dz) || 1;
  return [dx / long, dz / long];
};

/** Where other roads meet each other, they get round corners. */
function roundCorners(ways: readonly Strand[], links: Net['links']): Net['bends'] {
  const bends: Net['bends'] = [];
  for (const list of links.values()) {
    if (list.length < 2) continue;
    const isEnd = ([n, i]: readonly [number, number]) => i === 0 || i === ways[n]!.x.length - 1;
    const ends = list.filter(isEnd);
    for (const [n, i] of ends) {
      const s = ways[n]!;
      if (!isCarRoad(s.kind)) continue;
      const [dx, dz] = awayFrom(s, i);
      // Something goes across there.
      const others = list.filter(([m]) => m !== n && isCarRoad(ways[m]!.kind));
      const isAcross = others.some(([m, k]) => { const [ox, oz] = awayFrom(ways[m]!, k === 0 || k === ways[m]!.x.length - 1 ? k : 0); const [px, pz] = k > 0 && k < ways[m]!.x.length - 1 ? [ways[m]!.x[k + 1]! - ways[m]!.x[k - 1]!, ways[m]!.z[k + 1]! - ways[m]!.z[k - 1]!] : [ox, oz]; return Math.abs(dx * pz - dz * px) / (Math.hypot(px, pz) || 1) > 0.6; });
      if (isAcross && list.length + ends.length !== 4 && s.along.at(-1)! > 9) {
        const flare = s.kind === 'street' ? 2.4 : 3.4;
        s.flares[i === 0 ? 0 : 1] = flare;
        const wide = Math.max(...others.map(([m]) => ways[m]!.width));
        if (s.along.at(-1)! > wide + 9) s.stops[i === 0 ? 0 : 1] = wide / 2 + flare * 0.7;
      }
    }
    if (ends.length === 2 && list.length === 2) {
      const [[n, i], [m, k]] = [ends[0]!, ends[1]!];
      const [a, b] = [awayFrom(ways[n]!, i), awayFrom(ways[m]!, k)];
      if (isCarRoad(ways[n]!.kind) && isCarRoad(ways[m]!.kind) && a[0] * b[0] + a[1] * b[1] > -0.97) bends.push({ x: ways[n]!.x[i]!, z: ways[n]!.z[i]!, way: ways[n]!.width < ways[m]!.width ? ways[n]! : ways[m]!, at: ways[n]!.width < ways[m]!.width ? i : k });
    }
  }
  return bends;
}

/** Where roads meet, no line of one goes over the asphalt of another. What is left out makes no room, so this comes after everything else. */
function clearLines(ways: readonly Strand[], own: OwnRoad, heightAt: (n: number, i: number) => number): void {
  const cell = 14;
  const cells = new Map<number, [way: number, at: number][]>();
  const keyOf = (x: number, z: number) => Math.floor(x / cell) * 100_003 + Math.floor(z / cell);
  // Farther away, no lines are drawn.
  const isSeen = (s: Strand, i: number) => isCarRoad(s.kind) && s.hidden[i] !== 2 && s.sample[i]! >= 0 && Math.abs(s.side[i]!) < 125;
  ways.forEach((s, n) => {
    s.bare = new Uint8Array(s.x.length);
    for (let i = 0; i + 1 < s.x.length; i++) {
      if (!isSeen(s, i)) continue;
      const key = keyOf((s.x[i]! + s.x[i + 1]!) / 2, (s.z[i]! + s.z[i + 1]!) / 2);
      const list = cells.get(key);
      if (list) list.push([n, i]);
      else cells.set(key, [[n, i]]);
    }
  });
  ways.forEach((s, n) => {
    for (let i = 0; i + 1 < s.x.length; i++) {
      if (!isSeen(s, i)) continue;
      const [ax, az, bx, bz] = [s.x[i]!, s.z[i]!, s.x[i + 1]!, s.z[i + 1]!];
      const long = Math.hypot(bx - ax, bz - az) || 1;
      const [nx, nz] = [-(bz - az) / long, (bx - ax) / long];
      const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
      const high = s.sample[i]! < 0 ? 0 : (heightAt(n, i) + heightAt(n, i + 1)) / 2;
      const beside = s.width / 2 - 0.35;
      // On the own road
      if (s.sample[i]! >= 0 && s.sample[i + 1]! >= 0 && Math.abs(s.side[i]!) < 40) [-1, 1, 0].forEach((side, bit) => {
        const isSame = s.sample[i + 1]! >= s.sample[i]!;
        const across = Math.sqrt(Math.max(0, 1 - s.turn[i]! ** 2));
        if ([0.05, 0.35, 0.65, 0.95].some((t) => {
          const at = Math.round(s.sample[i]! + (s.sample[i + 1]! - s.sample[i]!) * t);
          const { far, right } = own.edgesAt(at);
          const there = s.side[i]! + (s.side[i + 1]! - s.side[i]!) * t + side * beside * (isSame ? 1 : -1) * across;
          return there > far - 0.1 && there < right + 0.1 && Math.abs(own.heightAt(at) - high) < 1;
        })) s.bare[i]! |= 1 << bit;
      });
      for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const [m, k] of cells.get(keyOf(mx + u * cell, mz + v * cell)) ?? []) {
        if (m === n && Math.abs(k - i) < 4) continue;
        const o = ways[m]!;
        const [cx, cz, dx, dz] = [o.x[k]!, o.z[k]!, o.x[k + 1]! - o.x[k]!, o.z[k + 1]! - o.z[k]!];
        if (Math.hypot(cx + dx / 2 - mx, cz + dz / 2 - mz) > 5 + (s.width + o.width) / 2) continue;
        // One of them goes over the other one.
        if (s.sample[i]! >= 0 && o.sample[k]! >= 0 && Math.abs((heightAt(m, k) + heightAt(m, k + 1)) / 2 - high) > 2.5) continue;
        const square = dx * dx + dz * dz || 1;
        [-1, 1, 0].forEach((side, bit) => {
          if (s.bare[i]! & (1 << bit)) return;
          // The dashed line of the larger road goes on through a junction.
          if (bit === 2 && isFirst(ways, n, m)) return;
          for (const t of [0.05, 0.35, 0.65, 0.95]) {
            const [px, pz] = [ax + (bx - ax) * t + nx * side * beside, az + (bz - az) * t + nz * side * beside];
            const q = Math.max(0, Math.min(1, ((px - cx) * dx + (pz - cz) * dz) / square));
            if (Math.hypot(cx + dx * q - px, cz + dz * q - pz) < o.width / 2 - 0.1) { s.bare[i]! |= 1 << bit; return; }
          }
        });
      }
    }
    // One stops where the own kerbs begin, and not somewhere in the middle of a large junction.
    for (const end of [0, 1] as const) {
      if (!s.stops[end]) continue;
      const last = s.x.length - 1;
      let i = end ? last - 1 : 0;
      while (i >= 0 && i < last && s.bare[i]! & 3) i += end ? -1 : 1;
      const away = i < 0 || i >= last ? Infinity : end ? s.along[last]! - s.along[i + 1]! : s.along[i]!;
      s.stops[end] = away > 34 || s.hidden[i] ? 0 : Math.max(s.stops[end], away + 0.6);
    }
  });
}

/** Which parts of a road one can see, from the first point of each one to its last point. */
export function runsSeen(s: Strand): [from: number, to: number][] {
  const runs: [number, number][] = [];
  for (let i = 0; i + 1 < s.x.length; i++) {
    if (s.hidden[i]) continue;
    const run = runs.at(-1);
    if (run && run[1] === i) run[1] = i + 1;
    else runs.push([i, i + 1]);
  }
  return runs;
}

/** Whether a road that one can see just stops at a point, without anything that explains it. */
export function isLoose({ ways, links, ties, arms }: Pick<Net, 'ways' | 'links' | 'ties' | 'arms'>, own: OwnRoad, heightAt: (n: number, i: number) => number, n: number, i: number, way: 1 | -1): boolean {
  const s = ways[n]!;
  const last = s.x.length - 1;
  const sample = s.sample[i]!;
  // Too far away, or at the edge of what is known
  if (sample < 0 || Math.abs(s.side[i]!) > 120) return false;
  if (i === 0 ? s.start : i === last ? s.end : null) return false;
  // It goes on inside of another road, or below the own one.
  const before = way > 0 ? i - 1 : i;
  if (before >= 0 && before < last && s.hidden[before] === 1) return false;
  const { far, right } = own.edgesAt(Math.round(sample));
  if (s.side[i]! < right + 1 && s.side[i]! > far - 1) return false;
  const isThere = (m: number, k: number) => [k - 1, k].some((at) => at >= 0 && at < ways[m]!.x.length - 1 && ways[m]!.hidden[at] !== 2);
  const node = s.node[i]!;
  if (node >= 0 && (links.get(node) ?? []).some(([m, k]) => (m !== n || k !== i) && isThere(m, k))) return false;
  const inner = way > 0 ? i : i - 1;
  if ([inner, before].some((k) => (ties.get(s)?.get(k) ?? []).some(({ way: m, at }) => ways[m]!.hidden[at] !== 2 && Math.abs(heightAt(m, at) - heightAt(n, i)) < 1.5))) return false;
  // On the map, too, it ends there, at a house or in a yard. Larger roads and railways go on somewhere.
  if (s.kind !== 'street' && s.kind !== 'track') return true;
  return !((i === 0 || i === last) && (node < 0 || (arms.get(node) ?? 0) < 2));
}

/** What ends somewhere in a meadow is better not there at all, if it is not longer than this. */
const longestLoose = (s: Strand) => (s.kind === 'rail' ? 500 : s.kind === 'ramp' ? 220 : s.isHalf || s.kind === 'motorway' || s.kind === 'dual' ? 90 : 260);

/** Short pieces that lie alone somewhere are left out. */
function dropLoose(net: Pick<Net, 'ways' | 'links' | 'ties' | 'arms'>, own: OwnRoad, heightAt: (n: number, i: number) => number): void {
  for (let round = 0; round < 6; round++) {
    let isSame = true;
    net.ways.forEach((s, n) => {
      for (const [from, to] of runsSeen(s)) {
        const long = s.along[to]! - s.along[from]!;
        if (long > longestLoose(s) || !(isLoose(net, own, heightAt, n, from, 1) || isLoose(net, own, heightAt, n, to, -1))) continue;
        for (let i = from; i < to; i++) s.hidden[i] = 2;
        isSame = false;
      }
    });
    if (isSame) break;
  }
}

/** How far a point is from the middle of a part of a road. */
function toPart(o: Strand, k: number, px: number, pz: number): number {
  const [x, z, dx, dz] = [o.x[k]!, o.z[k]!, o.x[k + 1]! - o.x[k]!, o.z[k + 1]! - o.z[k]!];
  const t = Math.max(0, Math.min(1, ((px - x) * dx + (pz - z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x + dx * t - px, z + dz * t - pz);
}

/** A slip road that comes from one side joins the half of a road that it reaches first, and does not go on through it to the other one. */
function endAtFirstHalf({ ways, ties }: Pick<Net, 'ways' | 'ties'>): void {
  ways.forEach((s) => {
    if (s.isHalf || !isCarRoad(s.kind)) return;
    const last = s.x.length - 1;
    for (const end of [0, 1] as const) {
      const at = end ? last : 0;
      const parts = Array.from({ length: last }, (_, k) => (end ? last - 1 - k : k)).filter((i) => Math.abs(s.along[at]! - s.along[end ? i + 1 : i]!) < 40);
      const halves = [...new Set(parts.flatMap((i) => (ties.get(s)?.get(i) ?? []).map(({ way: m }) => ways[m]!).filter((o) => o.isHalf)))];
      if (!halves.length) continue;
      const placeOn = (o: Strand, i: number) => {
        let [far, side] = [Infinity, 0];
        for (let k = 0; k + 1 < o.x.length; k++) {
          if (Math.abs(o.x[k]! - s.x[i]!) > 40) continue;
          const away = toPart(o, k, s.x[i]!, s.z[i]!);
          if (away < far) [far, side] = [away, Math.sign((o.x[k + 1]! - o.x[k]!) * (s.z[i]! - o.z[k]!) - (o.z[k + 1]! - o.z[k]!) * (s.x[i]! - o.x[k]!))];
        }
        return { far, side };
      };
      const inner = (k: number) => (end ? parts[k]! : parts[k]! + 1);
      const isOn = (o: Strand, i: number) => placeOn(o, i).far < o.width / 2 - 0.8;
      // Seen from its other end: the half that it comes to first. What comes out on the other side of this one is left out.
      const first = parts.findLastIndex((_, k) => halves.some((o) => isOn(o, inner(k))));
      if (first < 0 || first + 1 >= parts.length) continue;
      const half = halves.find((o) => isOn(o, inner(first)))!;
      const from = placeOn(half, inner(first + 1)).side;
      const isThrough = (i: number) => { const { far, side } = placeOn(half, i); return side !== from && far > half.width / 2 - 0.8; };
      const gone = parts.slice(0, first + 1).filter((i) => isThrough(i) || isThrough(i + 1));
      if (!gone.length) continue;
      for (const i of parts.slice(0, parts.indexOf(gone.at(-1)!) + 1)) s.hidden[i] = 2;
      s.stops[end] = 0;
    }
  });
}

/** A very short link between two roads is left out if they touch each other there anyway. */
function dropLinks({ ways, links, ties }: Pick<Net, 'ways' | 'links' | 'ties'>): void {
  ways.forEach((s, n) => {
    const last = s.x.length - 1;
    if (!isCarRoad(s.kind) || s.start || s.end || s.along[last]! > 60) return;
    const at = (i: number) => (links.get(s.node[i]!) ?? []).filter(([m]) => m !== n);
    const [from, to] = [at(0), at(last)];
    const isTouching = from.some(([a, i]) => to.some(([b, k]) => {
      if (a === b) return Math.abs(ways[a]!.along[i]! - ways[a]!.along[k]!) < 45;
      const near = (m: number, i: number, o: number) => [...(ties.get(ways[m]!) ?? [])].some(([part, touches]) => Math.abs(ways[m]!.along[part]! - ways[m]!.along[i]!) < 32 && touches.some(({ way }) => way === o));
      return near(a, i, b) || near(b, k, a);
    }));
    if (isTouching) s.hidden.fill(2);
  });
}

/** Where roads meet, their kerbs end. */
function clearJunctions(ways: readonly Strand[], mouths: readonly Mouth[]): void {
  const cell = 14;
  const cells = new Map<number, [way: Strand, at: number][]>();
  const keyOf = (x: number, z: number) => Math.floor(x / cell) * 100_003 + Math.floor(z / cell);
  const paved = ways.filter((s) => isCarRoad(s.kind));
  for (const s of paved) for (let i = 0; i + 1 < s.x.length; i++) {
    const key = keyOf((s.x[i]! + s.x[i + 1]!) / 2, (s.z[i]! + s.z[i + 1]!) / 2);
    const list = cells.get(key);
    if (list) list.push([s, i]);
    else cells.set(key, [[s, i]]);
  }
  for (const s of ways) s.bare = new Uint8Array(s.x.length);
  // The kerb of a mouth ends where the asphalt of another road or mouth is.
  const outlines = mouths.map(outlineOf);
  mouths.forEach((mouth, m) => mouth.sides.forEach((side, n) => side.slice(1).forEach(([x, z], k) => {
    const [px, pz] = [(x + side[k]![0]) / 2, (z + side[k]![1]) / 2];
    let is = outlines.some((ring, o) => o !== m && isInRing(ring, px, pz));
    for (let u = -1; u <= 1 && !is; u++) for (let v = -1; v <= 1 && !is; v++) is = (cells.get(keyOf(px + u * cell, pz + v * cell)) ?? []).some(([o, i]) => {
      if (o === mouth.way) return false;
      const [dx, dz] = [o.x[i + 1]! - o.x[i]!, o.z[i + 1]! - o.z[i]!];
      const t = Math.max(0, Math.min(1, ((px - o.x[i]!) * dx + (pz - o.z[i]!) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(o.x[i]! + dx * t - px, o.z[i]! + dz * t - pz) < o.width / 2;
    });
    mouth.bare[n]![k] = is;
  })));
}

/** The points of a road that are over the own one, where it crosses at the point `c`, with the first ones behind it on both sides. */
function pointsOver(s: Strand, c: number, own: OwnRoad): number[] {
  const over: number[] = [];
  for (const way of [-1, 1]) for (let i = way < 0 ? c - 1 : c; i >= 0 && i < s.x.length && s.sample[i]! >= 0; i += way) {
    if (way < 0) over.unshift(i);
    else over.push(i);
    const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
    if (s.side[i]! > right + 4 + (s.width / 2) * (1 - s.turn[i]!) || s.side[i]! < Math.min(far - 6, -sight)) break;
    // It can run beside the own road for a long way before it crosses. There it is no bridge yet.
    if (Math.abs(s.along[i]! - s.along[c]!) > 12 && s.turn[i]! < 0.5 && s.side[i]! < far - 3 - s.width / 2) break;
  }
  return over;
}

/** Metres from a point to the own road along the line, on the way to its start or its end, or Infinity if it does not lead there. */
function toOwn({ along, start, end }: Strand, i: number): number {
  return Math.min(start ? along[i]! : Infinity, end ? along.at(-1)! - along[i]! : Infinity);
}

/** A road that joins at a small angle, as slip roads do. */
function isSlip(s: Strand, atStart: boolean): boolean {
  if ((atStart ? !s.start || s.start === 'ring' : !s.end || s.end === 'ring') || s.kind === 'street' || s.kind === 'track') return false;
  let [sum, count] = [0, 0];
  s.along.forEach((a, i) => {
    const away = atStart ? a : s.along.at(-1)! - a;
    if (away < 3 || away > 20 || s.sample[i]! < 0) return;
    sum += s.turn[i]!;
    count++;
  });
  return count > 1 && isCarRoad(s.kind) && sum / count < (s.kind === 'ramp' || s.kind === 'motorway' ? 0.6 : 0.4);
}

/** Moves each road to the side until it fits beside the own one and beside those that are closer to it. */
function makeRoom(parts: readonly Strand[], path: Path, own: OwnRoad, metres: Net['metres']): Strand[] {
  /** How far each side of the own road is taken already, for each sample. */
  const taken = { left: new Map<number, number>(), right: new Map<number, number>() };
  const edge = (isRight: boolean, i: number) => { const { far, right } = own.edgesAt(i); return isRight ? right : -far; };
  const takenAt = (isRight: boolean, i: number) => Math.max((isRight ? taken.right : taken.left).get(i) ?? 0, edge(isRight, i));

  const kept: Strand[] = [];
  const work = parts.map((s) => {
    const closest = s.side.reduce((sum, d, i) => (s.sample[i]! >= 0 && s.turn[i]! < 0.45 ? { sum: sum.sum + Math.abs(d), n: sum.n + 1 } : sum), { sum: 0, n: 0 });
    const [slipStart, slipEnd] = [isSlip(s, true), isSlip(s, false)];
    s.slips = { start: slipStart, end: slipEnd };
    return { s, slipStart, slipEnd, order: (slipStart || slipEnd ? 0 : 100) + (closest.n ? closest.sum / closest.n : 1000) };
  }).sort((a, b) => a.order - b.order);

  for (const { s, slipStart, slipEnd } of work) {
    const { x, side, sample, turn, along, width, kind } = s;
    const last = x.length - 1;
    if (!sample.some((v) => v >= 0)) {
      kept.push(s);
      continue;
    }
    if (isCarRoad(kind)) for (let i = 1; i <= last; i++) if (sample[i]! >= 0 && Math.abs(side[i]!) < 40) metres.all += along[i]! - along[i - 1]!;
    // Close to the own road, the side can be a matter of centimetres, so the part further away decides.
    const sideOf = (i: number): boolean => {
      if (Math.abs(side[i]!) > 2.5 || s.over.length || s.under.length) return side[i]! > 0;
      for (let k = 1; k <= last; k++) for (const n of [i - k, i + k]) if (n >= 0 && n <= last && sample[n]! >= 0 && Math.abs(side[n]!) > 2.5) return side[n]! > 0;
      return side[i]! > 0;
    };
    const crossings = [...s.over, ...s.under].map((i) => along[i]!);
    const push = new Float64Array(last + 1);
    /** How much a point has to be there, and not only near it, from 0 to 1. */
    const must = new Float64Array(last + 1);
    for (let i = 0; i <= last; i++) {
      if (sample[i]! < 0) continue;
      const isRight = sideOf(i);
      const away = side[i]! > 0 === isRight ? Math.abs(side[i]!) : -Math.abs(side[i]!);
      const at = Math.round(sample[i]!);
      const [a, b] = [slipStart ? along[i]! : Infinity, slipEnd ? along[last]! - along[i]! : Infinity];
      const slip = Math.min(a, b);
      // Roads across the own one stay as they are, and so do those on another level where they cross.
      let hold = slip < taper * 1.6 ? 1 : 1 - smooth((turn[i]! - 0.32) / 0.3);
      for (const c of crossings) hold *= smooth((Math.abs(along[i]! - c) - 14) / 46);
      if (toOwn(s, i) < 1e9 && slip === Infinity) hold *= smooth((toOwn(s, i) - 10) / 40);
      hold *= smooth((reach + 6 - away) / 12);
      if (hold <= 0) continue;
      const beside = slip < taper ? edge(isRight, at) - width / 2 + width * smooth(slip / taper) : takenAt(isRight, at) + width / 2 + verge * (slip < Infinity ? smooth((slip - taper) / 30) : 1);
      const needs = Math.max(0, beside - away) * hold;
      push[i] = needs;
      must[i] = smooth((hold - 0.45) / 0.45);
    }
    const soft = Float64Array.from(push, (_, i) => mean(push as unknown as number[], i, 5, (v) => v));
    // Rails have no sharp bends. They stay almost where they are, and end at a road that has no room for them.
    const moves = soft.map((v, i) => Math.min(kind === 'rail' ? 2.5 : Infinity, v + must[i]! * Math.max(0, push[i]! - v)));
    // A large road keeps its distance over a long way. If each place moved as far as it needs, it would wind like a snake.
    const isLarge = s.isHalf || kind === 'motorway' || kind === 'dual';
    if (isLarge) keepDistance(moves, along, crossings, slipStart, slipEnd);
    s.moved = moves;
    // Where really nothing fits, a road is left out rather than drawn through others.
    const isGone = (i: number) => { for (let k = Math.max(0, i - 4); k <= Math.min(last, i + 4); k++) if (moves[k]! > farthest) return true; return false; };
    const gone = moves.map((_, i) => Number(isGone(i)));
    if (gone.includes(1) && along[last]! < 160) {
      if (isCarRoad(kind)) for (let i = 1; i <= last; i++) if (sample[i]! >= 0 && Math.abs(side[i]!) < 40) metres.gone += along[i]! - along[i - 1]!;
      continue;
    }
    for (let i = 0; i <= last; i++) {
      if (sample[i]! < 0 || gone[i]) continue;
      const isRight = sideOf(i);
      let away = (side[i]! > 0 === isRight ? Math.abs(side[i]!) : -Math.abs(side[i]!)) + moves[i]!;
      // A large road leaves the own one softly, or its edge would have a corner there.
      const leaves = isLarge ? Math.min(slipStart ? along[i]! : Infinity, slipEnd ? along[last]! - along[i]! : Infinity) : Infinity;
      const goal = edge(isRight, Math.round(sample[i]!)) - width / 2;
      if (leaves < softly && away > goal) away = goal + (away - goal) * smooth(leaves / softly);
      if (moves[i]! > 0.01 || leaves < softly) {
        const [px, pz] = placeAt(path, sample[i]!, isRight ? away : -away);
        s.x[i] = px;
        s.z[i] = pz;
        side[i] = isRight ? away : -away;
      }
      if (turn[i]! < 0.5 && !crossings.some((c) => Math.abs(along[i]! - c) < 30)) {
        const map = isRight ? taken.right : taken.left;
        const next = i < last && sample[i + 1]! >= 0 ? Math.round(sample[i + 1]!) : Math.round(sample[i]!);
        const [p, q] = [Math.min(Math.round(sample[i]!), next), Math.max(Math.round(sample[i]!), next)];
        if (q - p < 12) for (let k = p; k <= q; k++) map.set(k, Math.max(map.get(k) ?? 0, away + width / 2));
      }
    }
    if (!gone.includes(1)) {
      kept.push(s);
      continue;
    }
    // A long line is missing only where it has no room.
    for (let i = 0; i <= last;) {
      if (gone[i]) {
        if (i && isCarRoad(kind) && sample[i]! >= 0 && Math.abs(side[i]!) < 40) metres.gone += along[i]! - along[i - 1]!;
        i++;
        continue;
      }
      let to = i;
      while (to < last && !gone[to + 1]) to++;
      if (to - i > 5) kept.push({ ...partOf(s, i, to), moved: moves.slice(i, to + 1) });
      i = to + 1;
    }
  }
  return kept;
}

/** Moves each part of a road as far as the parts around it, softly. It still comes back to its place at a crossing and at the end of a slip road. */
function keepDistance(moves: Float64Array, along: readonly number[], crossings: readonly number[], slipStart: boolean, slipEnd: boolean): void {
  const last = moves.length - 1;
  const around = (list: Float64Array, far: number, pick: (from: number, to: number) => number) => list.map((_, i) => {
    let [from, to] = [i, i];
    while (from > 0 && along[i]! - along[from - 1]! <= far) from--;
    while (to < last && along[to + 1]! - along[i]! <= far) to++;
    return pick(from, to);
  });
  const most = around(moves, 34, (from, to) => { let v = 0; for (let k = from; k <= to; k++) v = Math.max(v, moves[k]!); return v; });
  let even = most;
  for (let round = 0; round < 2; round++) { const old = even; even = around(old, 28, (from, to) => { let sum = 0; for (let k = from; k <= to; k++) sum += old[k]!; return sum / (to - from + 1); }); }
  for (let i = 0; i <= last; i++) {
    const slip = Math.min(slipStart ? along[i]! : Infinity, slipEnd ? along[last]! - along[i]! : Infinity);
    let share = slip < Infinity ? smooth(slip / (taper * 1.6)) : 1;
    for (const c of crossings) share *= smooth((Math.abs(along[i]! - c) - 14) / 46);
    moves[i] = Math.max(moves[i]!, even[i]! * share);
  }
}

/** In front of the own road, a street can run beside it for some metres. There is no place for that here, so it goes straight to it. */
function straighten(s: Strand, own: OwnRoad, atStart: boolean, ways: readonly Strand[]): void {
  if ((atStart ? s.start : s.end) !== 'own' || s.kind === 'ramp' || s.kind === 'motorway') return;
  const order = s.x.map((_, i) => i);
  if (!atStart) order.reverse();
  const beyond = (i: number) => { const { far, right } = own.edgesAt(Math.round(s.sample[i]!)); return Math.max(s.side[i]! - right, far - s.side[i]!); };
  const k = order.findIndex((i) => s.sample[i]! < 0 || beyond(i) > s.width + 4 || (beyond(i) > 1 && s.turn[i]! > 0.6));
  if (k < 2 || s.sample[order[k]!]! < 0 || s.x.length - k < 3) return;
  const i = order[k]!;
  // Somebody else meets it there, and needs it.
  if (order.slice(1, k).some((n) => s.node[n]! >= 0 && ways.some((o) => o !== s && o.node.includes(s.node[n]!)))) return;
  if (Math.abs(s.along[i]! - s.along[order[0]!]!) < beyond(i) * 1.6 || beyond(i) > 15) return;
  keep(s, atStart ? i : 0, atStart ? s.x.length : i + 1);
}

/** Only some of its points. */
function keep(s: Strand, from: number, to: number): void {
  for (const list of [s.x, s.z, s.node, s.sample, s.side, s.turn, s.along, s.from] as unknown[][]) list.splice(0, list.length, ...list.slice(from, to));
  const shift = (list: number[]) => list.map((i) => i - from).filter((i) => i >= 0 && i < to - from);
  [s.over, s.under] = [shift(s.over), shift(s.under)];
}

/** Cuts a road back from the edge of the own one, so that there is room for round corners. */
function makeCorners(s: Strand, own: OwnRoad, atStart: boolean): void {
  if ((atStart ? s.start : s.end) !== 'own' || s.kind === 'rail') return;
  const order = s.x.map((_, i) => i);
  if (!atStart) order.reverse();
  // It has been cut and moved since it was measured.
  for (let i = 0; i < s.x.length; i++) s.along[i] = i ? s.along[i - 1]! + Math.hypot(s.x[i]! - s.x[i - 1]!, s.z[i]! - s.z[i - 1]!) : 0;
  const first = order[0]!;
  const away = (i: number) => Math.hypot(s.x[i]! - s.x[first]!, s.z[i]! - s.z[first]!);
  const next = order.find((i) => away(i) > 5) ?? order.at(-1)!;
  if (s.sample[first]! < 0 || s.sample[next]! < 0 || away(next) < 2.5) return;
  const at = Math.round(s.sample[first]!);
  const { far, right } = own.edgesAt(at);
  if (Math.max(s.side[first]! - right, far - s.side[first]!) > 1.5 || own.isBridge(at) || own.isTunnel(at)) return;
  // How steeply it meets the own road: 1 at a right angle
  const steepness = Math.max(0.35, Math.min(1, Math.abs(s.side[next]! - s.side[first]!) / away(next)));
  const half = s.width / 2 / steepness;
  const back = Math.min((s.width / 2) * Math.sqrt(1 / steepness ** 2 - 1) + cornerOf(s.kind), Math.abs(s.along.at(-1)! - s.along[0]!) * 0.6, 11);
  const edge: Edge = { sample: s.sample[first]!, side: s.side[first]!, half };
  const gone1 = (i: number) => Math.abs(s.along[i]! - s.along[first]!);
  const k = order.findIndex((i) => gone1(i) >= back);
  if (k < 1 || s.sample[order[k]!]! < 0) return;
  const [i, before] = [order[k]!, order[k - 1]!];
  const t = (back - gone1(before)) / (gone1(i) - gone1(before) || 1);
  if (t < 0.97) {
    for (const list of [s.x, s.z, s.sample, s.side, s.turn, s.along]) list[before] = list[before]! + (list[i]! - list[before]!) * t;
    s.node[before] = -1;
    keep(s, atStart ? before : 0, atStart ? s.x.length : before + 1);
  } else keep(s, atStart ? i : 0, atStart ? s.x.length : i + 1);
  if (atStart) s.edges.start = edge;
  else s.edges.end = edge;
}

/** All roads end in front of a ring. In front of it, the map often has a line for each direction of one road, and only one of them stays. */
function oneArmEach(parts: readonly Strand[], rings: readonly Ring[], arms: ReadonlyMap<number, number>): void {
  for (const s of parts) endAtRing(s, rings);
  const taken = new Map<Ring, number[]>(rings.map((r) => [r, [r.arrives, r.leaves]]));
  const kindOf = (s: Strand) => order.indexOf(s.kind);
  for (const s of parts.toSorted((a, b) => kindOf(a) - kindOf(b) || b.along.at(-1)! - a.along.at(-1)!)) for (const atStart of [true, false]) {
    if ((atStart ? s.start : s.end) !== 'ring' || s.x.length < 2) continue;
    const i = atStart ? 0 : s.x.length - 1;
    const ring = ringOf(rings, s, i, atStart ? 1 : -1);
    if (!ring) continue;
    const angle = Math.atan2(s.z[i]! - ring.z, s.x[i]! - ring.x);
    const all = taken.get(ring)!;
    if (!all.some((a) => isSameArm(a, angle))) {
      all.push(angle);
      continue;
    }
    // It is gone up to the place where both lines are one road.
    const points = s.x.map((_, k) => k);
    if (!atStart) points.reverse();
    const k = points.find((p, n) => n > 0 && s.node[p]! >= 0 && (arms.get(s.node[p]!) ?? 0) > 2) ?? (atStart ? s.x.length - 1 : 0);
    keep(s, atStart ? k : 0, atStart ? s.x.length : k + 1);
    if (atStart) s.start = null;
    else s.end = null;
  }
}

/** What was cut in front of a ring ends there, and not at the own road. */
function endAtRing(s: Strand, rings: readonly Ring[]): void {
  for (const atStart of [true, false]) {
    if ((atStart ? s.start : s.end) !== 'own') continue;
    const order = s.x.map((_, i) => i);
    if (!atStart) order.reverse();
    if (!isAtRing(rings, s.x[order[0]!]!, s.z[order[0]!]!)) continue;
    const k = order.findIndex((i) => !isAtRing(rings, s.x[i]!, s.z[i]!));
    if (k < 1) continue;
    // The last point in the ring moves back to the place where the road ends.
    const [inside, outside] = [order[k - 1]!, order[k]!];
    for (let t = 0; t < 1; t += 0.1) {
      if (isAtRing(rings, s.x[inside]! + (s.x[outside]! - s.x[inside]!) * t, s.z[inside]! + (s.z[outside]! - s.z[inside]!) * t)) continue;
      for (const list of [s.x, s.z, s.sample, s.side, s.turn, s.along]) list[inside] = list[inside]! + (list[outside]! - list[inside]!) * t;
      break;
    }
    s.node[inside] = -1;
    keep(s, atStart ? inside : 0, atStart ? s.x.length : inside + 1);
    if (atStart) s.start = 'ring';
    else s.end = 'ring';
  }
}

/** One more point at an end of a road. */
function goOn(s: Strand, path: Path, atStart: boolean, sample: number, side: number): void {
  const i = atStart ? 0 : s.x.length - 1;
  const [x, z] = placeAt(path, sample, side);
  const long = Math.hypot(x - s.x[i]!, z - s.z[i]!);
  const put = <T>(list: T[], v: T) => { if (atStart) list.unshift(v); else list.push(v); };
  const along = atStart ? -long : s.along[i]! + long;
  const [turn, from] = [s.turn[i]!, s.from[i]!];
  put(s.x, x); put(s.z, z); put(s.node, -1); put(s.sample, sample); put(s.side, side); put(s.turn, turn); put(s.from, from); put(s.along, along);
  if (!atStart) return;
  s.along = s.along.map((v) => v + long);
  [s.over, s.under] = [s.over.map((k) => k + 1), s.under.map((k) => k + 1)];
}

/** A slip road that still ends beside the own road goes on until it has become a part of it. */
function endInLane(s: Strand, own: OwnRoad, path: Path, atStart: boolean): void {
  const [i, next] = atStart ? [0, Math.min(3, s.x.length - 1)] : [s.x.length - 1, Math.max(0, s.x.length - 4)];
  if (s.sample[i]! < 0 || s.sample[next]! < 0 || i === next) return;
  const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
  const isRight = s.side[i]! > (far + right) / 2;
  const goal = isRight ? right - s.width / 2 : far + s.width / 2;
  const gap = isRight ? s.side[i]! - goal : goal - s.side[i]!;
  if (gap < 0.6 || gap > 16) return;
  const way = Math.sign(s.sample[i]! - s.sample[next]!) || 1;
  const sample = s.sample[i]! + (way * Math.max(gap * 3, 6)) / step;
  if (sample > 1 && sample < path.count - 2) goOn(s, path, atStart, sample, goal);
}

/** A road that meets the own one at an angle ends at the edge of its asphalt. */
function endAtEdge(s: Strand, own: OwnRoad, path: Path, atStart: boolean): void {
  const meeting = atStart ? s.start : s.end;
  const order = s.x.map((_, i) => i);
  if (!atStart) order.reverse();
  const beyond = (i: number) => {
    if (s.sample[i]! < 0) return 1;
    const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
    return Math.max(s.side[i]! - right, far - s.side[i]!) + (meeting === 'bank' ? -1.2 : 0.3);
  };
  const k = order.findIndex((i) => beyond(i) > 0);
  if (k === 0 && s.sample[order[0]!]! >= 0) {
    // The map cut it before the own road, or it was moved away from it: it goes on to the edge.
    const gap = beyond(order[0]!);
    if (gap > 0.1 && gap < 16) goOn(s, path, atStart, s.sample[order[0]!]!, s.side[order[0]!]! - Math.sign(s.side[order[0]!]!) * gap);
  }
  if (k <= 0) return;
  const [inside, outside] = [order[k - 1]!, order[k]!];
  const [a, b] = [beyond(inside), beyond(outside)];
  const t = s.sample[outside]! < 0 ? 0 : -a / (b - a);
  const mix = (list: number[]) => { list[inside] = list[inside]! + (list[outside]! - list[inside]!) * t; };
  if (Math.abs(s.sample[outside]! - s.sample[inside]!) < 12) {
    mix(s.sample);
    mix(s.side);
    [s.x[inside], s.z[inside]] = placeAt(path, s.sample[inside]!, s.side[inside]!);
  }
  s.node[inside] = -1;
  keep(s, atStart ? inside : 0, atStart ? s.x.length : inside + 1);
}

/** The map has corners, and a moved road has more of them. Between junctions, roads for fast cars get soft bends. */
function soften(all: readonly Strand[]): [Strand, number][] {
  const meets = new Map<number, number>();
  for (const s of all) s.node.forEach((n, i) => { if (n >= 0) meets.set(n, (meets.get(n) ?? 0) + (i === 0 || i === s.x.length - 1 ? 1 : 2)); });
  const moved: [Strand, number][] = [];
  for (const s of all) {
    if (s.kind === 'street' || s.kind === 'track' || s.kind === 'rail') continue;
    const last = s.x.length - 1;
    const isFixed = s.node.map((n, i) => i === 0 || i === last || (n >= 0 && meets.get(n)! > 2));
    for (let round = 0; round < 6; round++) {
      const [x, z] = [s.x.slice(), s.z.slice()];
      for (let i = 1; i < last; i++) {
        if (isFixed[i]) continue;
        s.x[i] = x[i]! / 2 + (x[i - 1]! + x[i + 1]!) / 4;
        s.z[i] = z[i]! / 2 + (z[i - 1]! + z[i + 1]!) / 4;
      }
    }
    for (let i = 1; i < last; i++) if (!isFixed[i]) moved.push([s, i]);
  }
  return moved;
}

/** Where a road was moved, all others that meet it there come along, and are back in their place some metres later. */
function keepTogether(all: readonly Strand[], own: OwnRoad, path: Path): [Strand, number][] {
  const moved: [Strand, number][] = [];
  // Whoever meets a road on its bridge would stand in the own road. The junction moves to the end of the bridge.
  const ends = new Map<number, { of: Strand; left: [number, number]; right: [number, number] }>();
  for (const s of all) for (const c of s.over) {
    const over = pointsOver(s, c, own);
    const [a, b] = [over[0]!, over.at(-1)!];
    const [left, right] = s.side[a]! < s.side[b]! ? [a, b] : [b, a];
    for (const i of over) if (s.node[i]! >= 0 && i !== a && i !== b) ends.set(s.node[i]!, { of: s, left: [s.x[left]!, s.z[left]!], right: [s.x[right]!, s.z[right]!] });
  }
  const places = new Map<number, { x: number; z: number; weight: number }>();
  const widest = new Map<number, number>();
  for (const s of all) for (const n of s.node) if (n >= 0) widest.set(n, Math.max(widest.get(n) ?? 0, s.width));
  for (const s of all) s.node.forEach((n, i) => {
    if (n < 0) return;
    // The one that runs beside the own road decides, because it has no other place to go.
    const weight = (s.sample[i]! < 0 ? 0.1 : 1.2 - s.turn[i]!) + (s.isHalf ? 2 : 0) + ((s.moved?.[i] ?? 0) > 0.3 ? 4 : 0);
    const known = places.get(n);
    if (known && weight <= known.weight) return;
    let [x, z] = [s.x[i]!, s.z[i]!];
    const isMet = (s.start === 'own' && i === 0) || (s.end === 'own' && i === s.x.length - 1) || s.slips.start || s.slips.end;
    if (s.sample[i]! >= 0 && !isMet && !s.over.length && !s.under.length) {
      // A junction beside the own road never stands in it.
      const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
      const more = widest.get(n)! / 2 + 1;
      const side = s.side[i]! > (far + right) / 2 ? Math.max(s.side[i]!, right + more) : Math.min(s.side[i]!, far - more);
      if (side !== s.side[i]) [x, z] = placeAt(path, s.sample[i]!, side);
    }
    places.set(n, { x, z, weight });
  });
  for (const s of all) {
    const pulls = s.node.flatMap((n, i) => {
      const end = n >= 0 ? ends.get(n) : undefined;
      const place = n >= 0 ? places.get(n) : undefined;
      let [mx, mz] = place ? [place.x - s.x[i]!, place.z - s.z[i]!] : [0, 0];
      if (end && end.of !== s) {
        const beside = s.side.reduce((sum, d, k) => (s.sample[k]! >= 0 && Math.abs(s.along[k]! - s.along[i]!) < 60 ? sum + d + 6 : sum), 0);
        const [ex, ez] = beside < 0 ? end.left : end.right;
        [mx, mz] = [ex - s.x[i]!, ez - s.z[i]!];
      }
      return Math.hypot(mx, mz) > 0.05 ? [{ at: s.along[i]!, mx, mz }] : [];
    });
    if (!pulls.length) continue;
    const reachOf = 34;
    const [ox, oz] = [s.x.slice(), s.z.slice()];
    for (let i = 0; i < ox.length; i++) {
      let [mx, mz, sum, most] = [0, 0, 0, 0];
      for (const p of pulls) {
        const w = smooth(1 - Math.abs(s.along[i]! - p.at) / reachOf);
        if (!w) continue;
        // Exactly at the junction, only its own move counts.
        const strong = w / (0.02 + 1 - w);
        mx += p.mx * strong;
        mz += p.mz * strong;
        sum += strong;
        most = Math.max(most, w);
      }
      if (!sum) continue;
      s.x[i] = ox[i]! + (mx / sum) * most;
      s.z[i] = oz[i]! + (mz / sum) * most;
      moved.push([s, i]);
    }
  }
  return moved;
}

/** The height that a road beside the own one needs, so that the bank of the own one does not cover it. */
function bankAt(s: Strand, i: number, own: OwnRoad): number {
  const [sample, side] = [s.sample[i]!, s.side[i]!];
  if (sample < 0) return -Infinity;
  const at = Math.round(sample);
  const { far, right } = own.edgesAt(at);
  const out = Math.max(side - right, far - side) - s.width / 2 - 0.4;
  if (out > 12 || out < -s.width || own.isBridge(at) || own.isTunnel(at)) return -Infinity;
  return lowOn(own, sample, s.width) - under - Math.max(0, out - 1.2) / 1.5;
}

/** Metres above the own road that nothing may enter. */
export const room = 4.6;

/** Whether a part of a road would be in the way of the truck. That is only so in large junctions, where nothing fits any more, and then it is left out. */
function isInRoom(s: Strand, i: number, from: number, to: number, own: OwnRoad): boolean {
  if (s.sample[i]! < 0 || s.sample[i + 1]! < 0 || Math.abs(s.sample[i + 1]! - s.sample[i]!) > 12) return false;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const [sample, side, turn, y] = [s.sample, s.side, s.turn, [from, to] as const].map((v, k) => (k === 3 ? v[0]! + (v[1]! - v[0]!) * t : v[i]! + (v[i + 1]! - v[i]!) * t)) as [number, number, number, number];
    const high = y - heightOn(own, sample);
    if (high < 0.03 || high > room + thick + 0.1) continue;
    const { far, right } = own.edgesAt(Math.round(sample));
    const reaches = (s.width / 2 + 0.6) * (1 - turn);
    if (side < right - 0.3 + reaches && side > far + 0.3 - reaches) return true;
  }
  return false;
}

/** Whether a high road is over the own one or right beside it, where no bank has room. */
function isAbove(s: Strand, i: number, y: number, own: OwnRoad): boolean {
  if (s.sample[i]! < 0) return false;
  const at = Math.round(s.sample[i]!);
  const { far, right } = own.edgesAt(at);
  return s.side[i]! < right + s.width / 2 + 1 && s.side[i]! > far - s.width / 2 - 1 && y - heightOn(own, s.sample[i]!) > 4.7;
}

/** Samples: a road that crosses above can be raised this far beside the place where it crosses. */
const around = 48;

/** Gives a height to all roads beside some samples that lead over the own one, down from there along the net, and to those that meet it. */
/** What the bank of the own road has to leave free. */
function besideOwn(ways: readonly Strand[], own: OwnRoad, heightAt: (n: number, i: number) => number): Pick<Lifted, 'below' | 'beside' | 'level'> {
  const below = new Set<number>();
  const beside = { right: new Map<number, number>(), far: new Map<number, number>() };
  const level = { right: new Set<number>(), far: new Set<number>() };
  ways.forEach((s, n) => {
    for (let i = 0; i + 1 < s.x.length; i++) {
      const [a, b] = [s.sample[i]!, s.sample[i + 1]!];
      if (a < 0 || b < 0 || s.hidden[i] || Math.abs(b - a) > 12) continue;
      const wide = Math.ceil((s.width / 2 + 1) * Math.max(s.turn[i]!, s.turn[i + 1]!) / step);
      for (let at = Math.floor(Math.min(a, b)) - wide; at <= Math.ceil(Math.max(a, b)) + wide; at++) {
        const t = a === b ? 0 : Math.max(0, Math.min(1, (at - a) / (b - a)));
        const side = s.side[i]! + (s.side[i + 1]! - s.side[i]!) * t;
        const high = own.heightAt(at) - heightAt(n, i) - (heightAt(n, i + 1) - heightAt(n, i)) * t;
        const { far, right } = own.edgesAt(at);
        if (Math.abs(high) < 0.6 && isCarRoad(s.kind) && s.turn[i]! < 0.75) {
          const wide = s.width / 2 / Math.sqrt(1 - s.turn[i]! ** 2) + 0.2;
          if (Math.abs(side - right) < wide) level.right.add(at);
          if (Math.abs(side - far) < wide) level.far.add(at);
        }
        if (high < 0.35) continue;
        const reaches = Math.max(Math.abs(s.side[i + 1]! - s.side[i]!) / 2 * Number(a === b || Math.abs(b - a) < 1), (s.width / 2) * (1 - 0.6 * s.turn[i]!));
        const [toRight, toFar] = [side - reaches - right, far - side - reaches];
        if (toRight < 0.3 && toFar < 0.3) {
          if (high > 3.6) below.add(at);
          continue;
        }
        if (toRight > 0) beside.right.set(at, Math.min(beside.right.get(at) ?? 99, toRight));
        else if (toFar > 0) beside.far.set(at, Math.min(beside.far.get(at) ?? 99, toFar));
      }
    }
  });
  return { below, beside, level };
}

/** Metres by which a road on the side of a hill lies above its middle, so that it is level from edge to edge. It begins and ends softly, and roads that meet are at one height. */
function benchesOf(ways: readonly Strand[], links: Net['links'], own: OwnRoad, landAt: (x: number, z: number) => number, land: (s: Strand, i: number) => number): Float64Array[] {
  const all = ways.map((s) => {
    const bench = new Float64Array(s.x.length);
    if (!isCarRoad(s.kind)) return bench;
    for (let i = 0; i < s.x.length; i++) {
      if (s.sample[i]! < 0 || Math.abs(s.side[i]!) > 130) continue;
      const [a, b] = [Math.max(0, i - 1), Math.min(s.x.length - 1, i + 1)];
      const [dx, dz] = [s.x[b]! - s.x[a]!, s.z[b]! - s.z[a]!];
      const long = Math.hypot(dx, dz) || 1;
      const [ox, oz] = [((-dz / long) * s.width) / 2, ((dx / long) * s.width) / 2];
      const up = Math.max(landAt(s.x[i]! + ox, s.z[i]! + oz), landAt(s.x[i]! - ox, s.z[i]! - oz)) - land(s, i);
      if (up > 0.045 * s.width) bench[i] = Math.min(up, 1.6) * own.slopeAt(s.sample[i]!);
    }
    return bench;
  });
  const soften = () => ways.forEach((s, n) => {
    const bench = all[n]!;
    for (const way of [1, -1]) for (let k = 1; k < bench.length; k++) { const i = way > 0 ? k : bench.length - 1 - k; bench[i] = Math.max(bench[i]!, bench[i - way]! - 0.07 * Math.abs(s.along[i]! - s.along[i - way]!)); }
  });
  soften();
  for (const list of links.values()) {
    const most = Math.max(...list.map(([n, i]) => all[n]![i]!));
    for (const [n, i] of list) if (isCarRoad(ways[n]!.kind)) all[n]![i] = most;
  }
  soften();
  return all;
}

/**
 * Small roads lie on the land. On the side of a mountain they would lean over like a ribbon, and nobody would build them there. A road like
 * that is left out from one junction to the next. Far from the truck one sees it less, so there it may lean more.
 */
function leaveOutCrooked(ways: readonly Strand[], links: Net['links'], own: OwnRoad, heightAt: (n: number, i: number) => number, landAt: (x: number, z: number) => number): void {
  ways.forEach((s, n) => {
    if (s.kind !== 'street' && s.kind !== 'track' && s.kind !== 'road') return;
    const last = s.x.length - 1;
    const isJunction = (k: number) => k === 0 || k === last || (s.node[k]! >= 0 && (links.get(s.node[k]!)?.length ?? 0) > 1);
    const isCrooked = (i: number): boolean => {
      if (s.sample[i]! < 0 || (s.sample[i + 1] ?? -1) < 0 || s.hidden[i]) return false;
      // Where the own road crosses itself, nothing else has room.
      if (Math.abs(s.side[i]!) < 24 && own.isKnot(Math.round(s.sample[i]!))) return true;
      const [dx, dz] = [s.x[i + 1]! - s.x[i]!, s.z[i + 1]! - s.z[i]!];
      const long = Math.hypot(dx, dz);
      if (long < 1.5) return false;
      const [x, z] = [(s.x[i]! + s.x[i + 1]!) / 2, (s.z[i]! + s.z[i + 1]!) / 2];
      const [from, to] = [heightAt(n, i), heightAt(n, i + 1)];
      if (Math.abs((from + to) / 2 - landAt(x, z)) > 1.8) return false; // it has a bank or a bridge of its own
      const wide = Math.max(s.width, 4);
      const [ox, oz] = [((-dz / long) * wide) / 2, ((dx / long) * wide) / 2];
      const lean = Math.abs(landAt(x + ox, z + oz) - landAt(x - ox, z - oz)) / wide;
      const most = (Math.abs(s.side[i]!) < 75 ? 0.22 : 0.42) * (s.kind === 'road' ? 1.3 : 1);
      return lean > most || Math.abs(to - from) / long > most * 1.15;
    };
    for (let from = 0; from < last;) {
      let to = from + 1;
      while (!isJunction(to)) to++;
      let crooked = 0;
      for (let i = from; i < to; i++) if (isCrooked(i)) crooked += s.along[i + 1]! - s.along[i]!;
      if (crooked > Math.min(14, 0.2 * (s.along[to]! - s.along[from]!))) for (let i = from; i < to; i++) s.hidden[i] ||= 2;
      from = to;
    }
  });
}

/** Steeper than this, nobody would build a road. */
const steepestOf = (s: Strand) => (s.kind === 'motorway' || s.kind === 'dual' || s.isHalf ? 0.32 : s.kind === 'ramp' ? 0.21 : 0.17);

/**
 * In the middle of large junctions, there is no place for everything. Where two roads are neither at the same height nor far enough above
 * each other, or where one would be far too steep, the smaller one is left out, from one junction to the next.
 */
function hideConflicts(ways: readonly Strand[], links: Net['links'], ties: Net['ties'], bridges: Net['bridges'], own: OwnRoad, heightAt: (n: number, i: number) => number, landAt: (n: number, i: number) => number): void {
  const isKnown = ({ sample }: Strand, i: number) => sample[i]! >= 0 && (sample[i + 1] ?? -1) >= 0;
  const middle = (n: number, i: number) => (heightAt(n, i) + heightAt(n, i + 1)) / 2;
  /** Hides everything around a part up to the next junctions. */
  const hide = (n: number, i: number) => {
    const s = ways[n]!;
    const isJunction = (k: number) => s.node[k]! >= 0 && (links.get(s.node[k]!)?.length ?? 0) > 1;
    let [from, to] = [i, i + 1];
    // A motorway goes on. Only what is really in the way is missing.
    const isLarge = s.kind === 'motorway' || s.kind === 'dual' || s.kind === 'rail' || s.isHalf;
    while (!isLarge && from > 0 && !isJunction(from)) from--;
    while (!isLarge && to < s.x.length - 1 && !isJunction(to)) to++;
    for (let k = from; k < to; k++) s.hidden[k] ||= 2;
  };
  const isOut = (n: number, i: number) => ways[n]!.hidden[i] === 2;
  ways.forEach((s, n) => {
    const steepest = steepestOf(s);
    for (let i = 0; i + 1 < s.x.length; i++) {
      if (!isKnown(s, i) || s.hidden[i]) continue;
      const long = Math.max(2.5, Math.hypot(s.x[i + 1]! - s.x[i]!, s.z[i + 1]! - s.z[i]!));
      const isSteep = Math.abs(heightAt(n, i + 1) - heightAt(n, i)) / long > steepest && Math.abs(landAt(n, i + 1) - landAt(n, i)) / long < steepest / 2;
      if (isSteep || heightAt(n, i) - landAt(n, i) > 17) {
        hide(n, i);
        continue;
      }
      // Beside the own road or on it, but not at its height, and too close to go below or above it.
      const at = Math.round(s.sample[i]!);
      const { far, right } = own.edgesAt(at);
      const beside = Math.max(s.side[i]! - right, far - s.side[i]!) - (s.width / 2) * (1 - s.turn[i]!);
      const high = own.heightAt(at) - heightAt(n, i);
      if (beside < -0.4 && ((high > 0.9 && high < 4.2) || (high < -0.3 && high > -room))) hide(n, i);
    }
  });
  const clash = (n: number, i: number, m: number, k: number, needs: number) => {
    if (!isKnown(ways[n]!, i) || !isKnown(ways[m]!, k) || isOut(n, i) || isOut(m, k)) return;
    const high = Math.abs(middle(n, i) - middle(m, k));
    // Rails stay on the land, and go into the bank of a road that is higher.
    if (high < needs || (needs > 0 && (ways[n]!.kind === 'rail' || ways[m]!.kind === 'rail'))) return;
    const [a, b] = isFirst(ways, n, m) ? [m, k] : [n, i];
    hide(a, b);
  };
  for (const { upper, lower } of bridges) {
    if (!isKnown(ways[upper.way]!, upper.at) || !isKnown(ways[lower.way]!, lower.at) || isOut(upper.way, upper.at) || isOut(lower.way, lower.at)) continue;
    if (middle(upper.way, upper.at) - middle(lower.way, lower.at) < room) clash(upper.way, upper.at, lower.way, lower.at, -1);
  }
  ways.forEach((s, n) => ties.get(s)?.forEach((list, i) => { for (const { way: m, at: k } of list) if (n < m) clash(n, i, m, k, 0.7); }));
  // Tracks and rails never lie on the asphalt of a road. They end at its edge and go on behind it.
  ways.forEach((s, n) => {
    if (isCarRoad(s.kind)) return;
    ties.get(s)?.forEach((list, i) => {
      if (!isKnown(s, i) || s.hidden[i]) return;
      const [x, z] = [(s.x[i]! + s.x[i + 1]!) / 2, (s.z[i]! + s.z[i + 1]!) / 2];
      if (list.some(({ way: m, at: k }) => isCarRoad(ways[m]!.kind) && !isOut(m, k) && Math.abs(middle(n, i) - middle(m, k)) < 1.5 && toPart(ways[m]!, k, x, z) < ways[m]!.width / 2)) s.hidden[i] = 1;
    });
  });
  // What lost its other end in this way is no road any more.
  for (let round = 0; round < 4; round++) {
    let isSame = true;
    ways.forEach((s, n) => {
      if (s.kind === 'motorway' || s.kind === 'dual') return;
      for (const [i, part] of [[0, 0], [s.x.length - 1, s.x.length - 2]] as const) {
        if (s.hidden[part] === 2 || (i ? s.end : s.start) || s.along.at(-1)! > 110) continue;
        const list = links.get(s.node[i]!) ?? [];
        if (list.length < 2 || list.some(([m, k]) => m !== n && [k - 1, k].some((at) => at >= 0 && at < ways[m]!.x.length - 1 && ways[m]!.hidden[at] !== 2))) continue;
        hide(n, part);
        isSame = false;
      }
    });
    if (isSame) break;
  }
}

/** The ring at the end of a road. It begins a little further on. */
const ringOf = (rings: readonly Ring[], s: Strand, i: number, way: 1 | -1) => isAtRing(rings, s.x[i]! + (s.x[i]! - s.x[i + way]!) * 0.5, s.z[i]! + (s.z[i]! - s.z[i + way]!) * 0.5);

export function liftIn({ ways, links, mouths, ties, bridges, rings, arms: met }: Net, own: OwnRoad, landAt: (x: number, z: number) => number, first: number, last: number): Lifted {
  const found: number[] = [];
  const lands = new Map<Strand, Float64Array>();
  const land = (s: Strand, i: number) => {
    let all = lands.get(s);
    if (!all) lands.set(s, all = new Float64Array(s.x.length).fill(NaN));
    if (Number.isNaN(all[i]!)) all[i] = landAt(s.x[i]!, s.z[i]!);
    return all[i]!;
  };
  const isHere = (sample: number, more: number) => sample >= first - more && sample <= last + more;
  /** The last number is the height at the place where it comes from. */
  type Point = [value: number, way: number, point: number, origin: number];
  type Heights = Map<number, Map<number, [value: number, origin: number]>>;
  /** Goes along the net from some points, and gives each other one the best value that reaches it. */
  const twins = twinsOf(ways);
  const rank = ways.map((s) => order.indexOf(s.kind));
  const spread = (sources: readonly [value: number, way: number, point: number][], change: number, isBetter: (a: number, b: number) => boolean): Heights => {
    const best: Heights = new Map();
    // The best one is always on top, as in a heap.
    const open: Point[] = [];
    const push = (point: Point) => {
      let i = open.length;
      open.push(point);
      for (let up = (i - 1) >> 1; i > 0 && isBetter(open[i]![0], open[up]![0]); i = up, up = (i - 1) >> 1) [open[i], open[up]] = [open[up]!, open[i]!];
    };
    const pop = (): Point => {
      const top = open[0]!;
      const last = open.pop()!;
      if (!open.length) return top;
      open[0] = last;
      for (let i = 0; ;) {
        let next = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < open.length && isBetter(open[k]![0], open[next]![0])) next = k;
        if (next === i) return top;
        [open[i], open[next]] = [open[next]!, open[i]!];
        i = next;
      }
    };
    const set = (value: number, n: number, i: number, origin: number) => {
      const s = ways[n]!;
      // Below the land, or high above it, nothing has to be known any more.
      if (s.sample[i]! < 0 || (change < 0 ? value < land(s, i) : value > land(s, i) + 13)) return;
      let of = best.get(n);
      if (!of) best.set(n, of = new Map());
      const old = of.get(i);
      if (old !== undefined && !isBetter(value, old[0])) return;
      of.set(i, [value, origin]);
      push([value, n, i, origin]);
    };
    for (const [value, n, i] of sources) set(value, n, i, value);
    while (open.length) {
      const [value, n, i, origin] = pop();
      if (best.get(n)!.get(i)![0] !== value) continue;
      const s = ways[n]!;
      for (const k of [i - 1, i + 1]) {
        if (k < 0 || k >= s.x.length || s.sample[k]! < 0) continue;
        const long = Math.hypot(s.x[k]! - s.x[i]!, s.z[k]! - s.z[i]!);
        // On a hill, a road is a little steeper than the land. Otherwise it would never come back to it.
        const hill = (land(s, k) - land(s, i)) * Math.sign(change) + 0.03 * long;
        set(value + Math.sign(change) * Math.max(Math.abs(change) * long, hill), n, k, origin);
      }
      // A smaller road never pulls a larger one up or down.
      if (s.node[i]! >= 0) for (const [m, k] of links.get(s.node[i]!) ?? []) if ((m !== n || k !== i) && rank[m]! >= rank[n]!) set(value, m, k, origin);
      for (const { way, at } of ties.get(s)?.get(i) ?? []) if (rank[way]! >= rank[n]!) set(value, way, at, origin);
      const twin = twins.get(s)?.[i];
      if (twin && twin.share > 0.5) set(value, twin.way, twin.at + Math.round(twin.t), origin);
    }
    return best;
  };

  const [tops, limits]: [[number, number, number][], [number, number, number][]] = [[], []];
  const decks = new Map<Strand, Set<number>>();
  const joined = { right: new Set<number>(), far: new Set<number>() };
  const banks: [number, number, number][] = [];
  ways.forEach((s, n) => {
    if (!s.under.length) for (let i = 0; i < s.x.length; i++) {
      if (s.sample[i]! < 0 || !isHere(s.sample[i]!, around)) continue;
      const high = bankAt(s, i, own);
      if (high > land(s, i) + 0.1) banks.push([high, n, i]);
    }
    for (const c of s.over) {
      if (!isHere(s.sample[c]!, around)) continue;
      const at = Math.round(s.sample[c]!);
      if (isHere(at, 12)) found.push(at);
      const over = pointsOver(s, c, own);
      // The bridge is high enough over the highest point of the own road below it.
      const isRightOver = (i: number) => { const { far, right } = own.edgesAt(Math.round(s.sample[i]!)); return s.side[i]! > far - s.width / 2 - 1.5 && s.side[i]! < right + s.width / 2 + 1.5; };
      const high = Math.max(...over.map((i) => (i === c || isRightOver(i) ? heightOn(own, s.sample[i]!) : -Infinity)));
      const deck = decks.get(s) ?? new Set<number>();
      decks.set(s, deck);
      for (const i of over) {
        deck.add(i);
        tops.push([high + above + thick, n, i]);
      }
    }
    for (const [is, i, way] of [[s.start, 0, 1], [s.end, s.x.length - 1, -1]] as const) {
      const ring = is === 'ring' && s.sample[i]! >= 0 ? ringOf(rings, s, i, way) : undefined;
      if (ring) limits.push([own.heightAt(ring.enter) - under, n, i]);
      if (is !== 'own' || !isHere(s.sample[i]!, around)) continue;
      for (let k = i; k >= 0 && k < s.x.length && s.sample[k]! >= 0; k += way) {
        const at = Math.round(s.sample[k]!);
        const { far, right } = own.edgesAt(at);
        const isBeside = s.side[k]! < right + s.width / 2 + 0.7 && s.side[k]! > far - s.width / 2 - 0.7;
        if (!isBeside && k !== i) break;
        limits.push([lowOn(own, s.sample[k]!, s.width) - under, n, k]);
        if (!(way > 0 ? s.slips.start : s.slips.end)) continue;
        const reach = Math.ceil((s.width / 2 + 1.2) / step);
        for (let j = at - reach; j <= at + reach; j++) joined[s.side[k]! > (far + right) / 2 ? 'right' : 'far'].add(j);
      }
    }
  });
  /** Where a road goes through below a bridge. */
  const grounded = new Map<Strand, Set<number>>();
  const uppers = new Map<number, number[]>();
  for (const { upper: { way, at } } of bridges) { const list = uppers.get(way); if (list) list.push(at); else uppers.set(way, [at]); }
  /** It is on a bridge itself close to there. */
  const isUpper = (way: number, i: number) => uppers.get(way)?.some((at) => Math.abs(ways[way]!.along[at]! - ways[way]!.along[i]!) < 36) ?? false;
  let up: Heights, down: Heights, meet: Heights;
  let settled: Float64Array[] = [];
  let plains: Float64Array[] = [];
  /** The height that each point of a road should have, without its neighbours. */
  const lineOf = (s: Strand, n: number): Float64Array => {
    const line = Float64Array.from(s.x, (_, i) => (s.sample[i]! < 0 ? 0 : wishOf(n, i) ?? land(s, i)));
    const deck = [...(decks.get(s) ?? [])].filter((i) => s.sample[i]! >= 0).sort((a, b) => a - b);
    for (let j = 1; j < deck.length; j++) {
      const [a, b] = [deck[j - 1]!, deck[j]!];
      const long = s.along[b]! - s.along[a]!;
      if (b - a < 2 || long > stayUp) continue;
      for (let i = a + 1; i < b; i++) {
        if (s.sample[i]! < 0) continue;
        const between = line[a]! + ((line[b]! - line[a]!) * (s.along[i]! - s.along[a]!)) / long;
        line[i] = Math.max(line[i]!, Math.min(between, down.get(n)?.get(i)?.[0] ?? Infinity));
      }
    }
    return line;
  };
  const byOrder = ways.map((_, n) => n).sort((a, b) => (isFirst(ways, a, b) ? -1 : 1));
  /** It does not come close to the own road. */
  const isAlone = ways.map((s) => s.side.every((v, i) => s.sample[i]! < 0 || Math.abs(v) > 26));
  const neighbours = ways.map((s) => [...new Set([...(ties.get(s)?.values() ?? [])].flatMap((list) => list.map(({ way }) => way)))]);
  const lift = () => {
    up = spread(tops, -slope, (a, b) => a > b);
    down = spread(limits, steep, (a, b) => a < b);
    meet = spread([...limits, ...banks], -steep, (a, b) => a > b);
    plains = ways.map((s, n) => lineOf(s, n));
    settle();
  };
  /** The larger road decides about the height where two touch each other, and the other one is there in time. */
  const settle = () => {
    settled = [];
    /** On the land from one end to the other, and so is everything that touches it. */
    const flat = new Uint8Array(ways.length);
    const limited = new Set(limits.map(([, n]) => n));
    const road = own;
    const has = (n: number) => decks.has(ways[n]!);
    const kindOf = (n: number) => order.indexOf(ways[n]!.kind);
    for (const n of byOrder.toSorted((a, b) => kindOf(a) - kindOf(b) || Number(has(b)) - Number(has(a)) || a - b)) {
      const s = ways[n]!;
      if (isAlone[n] && !limited.has(n) && !decks.has(s) && !up.has(n) && !meet.has(n) && !twins.has(s) && neighbours[n]!.every((m) => flat[m] || !settled[m])) {
        flat[n] = 1;
        settled[n] = plains[n]!;
        continue;
      }
      const plain = (m: number, i: number) => plains[m]![i]!;
      const twin = twins.get(s);
      const own = Float64Array.from(s.x, (_, i) => {
        const high = plain(n, i);
        const other = twin?.[i];
        if (!other) return high;
        const there = settled[other.way] ? settled[other.way]![other.at]! * (1 - other.t) + settled[other.way]![other.at + 1]! * other.t : plain(other.way, other.at) * (1 - other.t) + plain(other.way, other.at + 1) * other.t;
        return high + ((settled[other.way] ? there : Math.max(high, there)) - high) * other.share;
      });
      settled[n] = own;
      const of = ties.get(s) ?? new Map<number, Touch[]>();
      const pulls: { at: number; by: number }[] = [];
      const weights = new Float64Array(s.x.length).fill(1);
      for (let i = 0; i < s.x.length; i++) {
        if (s.sample[i]! < 0) continue;
        const isFixedHere = decks.get(s)?.has(i) || grounded.get(s)?.has(i);
        // Beside the own road, or on it, there is no other height than its own.
        const at = Math.round(s.sample[i]!);
        const edges = road.edgesAt(at);
        const beside = Math.max(s.side[i]! - edges.right, edges.far - s.side[i]!) - (s.width / 2) * (1 - 0.8 * s.turn[i]!);
        const there = lowOn(road, s.sample[i]!, s.width) - under;
        const isEnd = (i === 0 && s.start === 'own') || (i === s.x.length - 1 && s.end === 'own');
        if (!isFixedHere && (isEnd || (beside < 1.5 && Math.abs(there - own[i]!) < 3.4)) && !road.isTunnel(at)) {
          pulls.push({ at: i, by: there - own[i]! });
          weights[i] = 3000;
          continue;
        }
        const other = twin?.[i];
        if (other && other.share > 0.98 && settled[other.way]) {
          pulls.push({ at: i, by: 0 });
          weights[i] = 300;
          continue;
        }
        if (isFixedHere) {
          pulls.push({ at: i, by: grounded.get(s)?.has(i) ? land(s, i) + 0.05 - own[i]! : 0 });
          weights[i] = 4;
          continue;
        }
        let [best, by]: [number, number | null] = [Infinity, null];
        for (const { way: m, at } of [...(of.get(i - 1) ?? []), ...(of.get(i) ?? [])]) {
          if (!settled[m] || m === n) continue;
          const o = ways[m]!;
          for (let k = Math.max(0, at - 1); k <= Math.min(o.x.length - 2, at + 1); k++) {
            if (o.sample[k]! < 0 || o.sample[k + 1]! < 0) continue;
            const [dx, dz] = [o.x[k + 1]! - o.x[k]!, o.z[k + 1]! - o.z[k]!];
            const t = Math.max(0, Math.min(1, ((s.x[i]! - o.x[k]!) * dx + (s.z[i]! - o.z[k]!) * dz) / (dx * dx + dz * dz || 1)));
            const away = Math.hypot(o.x[k]! + dx * t - s.x[i]!, o.z[k]! + dz * t - s.z[i]!);
            if (away < best && away < (s.width + o.width) / 2 + 0.3) [best, by] = [away, settled[m]![k]! + (settled[m]![k + 1]! - settled[m]![k]!) * t];
          }
        }
        if (by === null) continue;
        pulls.push({ at: i, by: by - own[i]! });
        weights[i] = 300;
      }
      if (pulls.length) {
      const before = own.slice();
      let next = 0;
      for (let i = 0; i < own.length; i++) {
        while (next < pulls.length && pulls[next]!.at < i) next++;
        const [a, b] = [next > 0 && pulls[next]?.at !== i ? pulls[next - 1] : undefined, pulls[next]];
        if (b?.at === i) { own[i] = before[i]! + b.by; continue; }
        const reachOf = (p: { by: number }) => 14 + Math.abs(p.by) / 0.045;
        const [u, v] = [a, b].map((p) => (p ? smooth(1 - Math.abs(s.along[p.at]! - s.along[i]!) / reachOf(p)) : 0)) as [number, number];
        if (u + v > 0) own[i] = before[i]! + ((a?.by ?? 0) * u + (b?.by ?? 0) * v) / Math.max(1, u + v);
      }
      // Between two places that are fixed, the slope is as even as it can be.
      const isFixed = new Set(pulls.map((p) => p.at));
      for (let round = 0; round < 200; round++) {
        let isSteep = false;
        for (let i = 1; i + 1 < own.length; i++) {
          if (isFixed.has(i) || s.sample[i - 1]! < 0 || s.sample[i + 1]! < 0) continue;
          const [p, q] = [s.along[i]! - s.along[i - 1]! || 1, s.along[i + 1]! - s.along[i]! || 1];
          if (Math.max(Math.abs(own[i]! - own[i - 1]!) / p, Math.abs(own[i + 1]! - own[i]!) / q) < 0.07) continue;
          own[i] = (own[i - 1]! * q + own[i + 1]! * p) / (p + q);
          isSteep = true;
        }
        if (!isSteep) break;
      }
      }
      round(s, own, weights);
    }
  };
  /** Takes the corners out of the heights of a road, from one place where it is not known to the next one. */
  const round = (s: Strand, own: Float64Array, weights: Float64Array) => {
    for (let from = 0; from < own.length;) {
      if (s.sample[from]! < 0) { from++; continue; }
      let to = from;
      while (to + 1 < own.length && s.sample[to + 1]! >= 0) to++;
      let isFlat = true;
      for (let i = from; i <= to && isFlat; i++) if (own[i]! > land(s, i) + 0.02) isFlat = false;
      if (!isFlat) curved(s.along.slice(from, to + 1), own.slice(from, to + 1), weights.slice(from, to + 1)).forEach((v, k) => {
        const i = from + k;
        // In the distance it comes back to the land, because nothing is known behind that.
        const share = smooth((seenToOf(s.kind) - 5 - Math.abs(s.side[i]!)) / 50);
        own[i] = land(s, i) + (v - land(s, i)) * share;
      });
      from = to + 1;
    }
  };
  const heightOf = (n: number, i: number): number | null => {
    const s = ways[n]!;
    if (s.sample[i]! < 0) return null;
    const high = settled[n]![i]!;
    return high > land(s, i) + 0.07 || decks.get(s)?.has(i) ? high : null;
  };
  const wishOf = (n: number, i: number): number | null => {
    const s = ways[n]!;
    const [top, limit] = [up.get(n)?.get(i), down.get(n)?.get(i)];
    const [a, b] = [top?.[0], meet.get(n)?.get(i)?.[0]];
    if (a === undefined && b === undefined) return null;
    const ground = land(s, i);
    let high = Math.min(Math.max(ground, a ?? ground, b ?? ground), Math.max(ground, limit?.[0] ?? Infinity));
    if (top && limit && top[0] > limit[0]) {
      // Between a bridge and the own road below it, there is less room than such a road needs. It rises evenly, and as steeply as it has to.
      const [toTop, toLimit] = [(top[1] - top[0]) / slope, (limit[0] - limit[1]) / steep];
      high = Math.max(ground, limit[1] + ((top[1] - limit[1]) * toLimit) / (toTop + toLimit || 1));
    }
    if (!isAbove(s, i, high, own)) {
      // On the asphalt of the own road, nothing is higher than it.
      const { far, right } = own.edgesAt(Math.round(s.sample[i]!));
      const reaches = (s.width / 2 + 0.6) * (1 - 0.7 * s.turn[i]!);
      if (s.side[i]! < right + reaches && s.side[i]! > far - reaches) high = Math.min(high, lowOn(own, s.sample[i]!, s.width) - under);
    }
    return high;
  };
  // The own road can leave one half and go through below the other one at once. Then they cannot have the same height there.
  const heightBeside = new Map<string, number>(limits.map(([value, n, i]) => [`${n} ${i}`, value]));
  for (const s of ways) for (const c of twins.has(s) ? s.over : []) {
    const pairs = twins.get(s)!;
    const top = tops.find(([, n, i]) => ways[n] === s && i === c)?.[0];
    if (top === undefined) continue;
    const away = (i: number) => Math.abs(s.along[i]! - s.along[c]!);
    const isApart = pairs.some((t, i) => t && away(i) < 130 && [t.at, t.at + 1].some((k) => top - (heightBeside.get(`${t.way} ${k}`) ?? Infinity) > 0.085 * away(i)));
    if (!isApart) continue;
    const share = (i: number) => smooth((away(i) - 130) / 60);
    pairs.forEach((t) => { if (t) for (const o of twins.get(ways[t.way]!) ?? []) if (o && ways[o.way] === s) o.share = Math.min(o.share, share(o.at)); });
    pairs.forEach((t, i) => { if (t) t.share = Math.min(t.share, share(i)); });
  }
  const [topsOfOwn, limitsOfOwn] = [tops.length, limits.length];
  const decksOfOwn = new Map([...decks].map(([s, all]) => [s, new Set(all)]));
  /** Halves that begin at the own road, but cannot come down to it from the height of the other one, are released there. */
  const released = new Set<string>();
  const release = (): boolean => {
    const before = released.size;
    ways.forEach((s, n) => {
      if (twins.has(s)) for (const [is, i, way] of [[s.start, 0, 1], [s.end, s.x.length - 1, -1]] as const) {
        if (is !== 'own' || s.sample[i]! < 0 || released.has(`${n} ${i}`)) continue;
        const away = (k: number) => Math.abs(s.along[k]! - s.along[i]!);
        let isSteep = false;
        for (let k = i + way; k >= 0 && k < s.x.length && away(k) < 90 && !isSteep; k += way) if (s.sample[k]! >= 0) isSteep = Math.abs(settled[n]![k]! - settled[n]![k - way]!) / Math.max(2.5, away(k) - away(k - way)) > 0.2;
        if (!isSteep) continue;
        released.add(`${n} ${i}`);
        const share = (k: number) => smooth((away(k) - 120) / 60);
        const pairs = twins.get(s)!;
        pairs.forEach((t) => { if (t) for (const o of twins.get(ways[t.way]!) ?? []) if (o && ways[o.way] === s) o.share = Math.min(o.share, share(o.at)); });
        pairs.forEach((t, k) => { if (t) t.share = Math.min(t.share, share(k)); });
      }
    });
    return released.size > before;
  };
  /** The lower road climbs up to the same bridge road close by, as slip roads do. It would push that one higher and higher. */
  const joining = new Map<Net['bridges'][number], boolean>();
  const isJoining = (bridge: Net['bridges'][number]): boolean => {
    let is = joining.get(bridge);
    if (is === undefined) {
      const { upper, lower } = bridge;
      const o = ways[lower.way]!;
      is = [...(ties.get(o) ?? [])].some(([i, list]) => Math.abs(o.along[i]! - o.along[lower.at]!) < 110 && list.some(({ way }) => way === upper.way));
      joining.set(bridge, is);
    }
    return is;
  };
  const isLargeRoad = (n: number) => ways[n]!.kind === 'motorway' || ways[n]!.kind === 'dual' || ways[n]!.isHalf;
  const dropped = new Set<Net['bridges'][number]>();
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) {
      tops.length = topsOfOwn;
      limits.length = limitsOfOwn;
      decks.clear();
      for (const [s, all] of decksOfOwn) decks.set(s, new Set(all));
      grounded.clear();
    }
    // What goes through below a bridge stays on the ground there, or all roads of a junction would push each other up.
    for (const bridge of bridges) for (const i of [bridge.lower.at, bridge.lower.at + 1]) {
      const { lower } = bridge;
      const s = ways[lower.way]!;
      if (dropped.has(bridge) || s.sample[i]! < 0 || !isHere(s.sample[i]!, around) || isUpper(lower.way, i) || decks.get(s)?.has(i)) continue;
      let of = grounded.get(s);
      if (!of) grounded.set(s, of = new Set());
      if (of.has(i)) continue;
      of.add(i);
      limits.push([land(s, i) + 0.05, lower.way, i]);
    }
    lift();
    // Bridges of other roads over each other. A road below can be high itself, so this goes on until all have enough room.
    for (let turn = 0; turn < 4; turn++) {
      let isDone = true;
      for (const bridge of bridges) {
        const { upper, lower } = bridge;
        const [s, o] = [ways[upper.way]!, ways[lower.way]!];
        if (dropped.has(bridge) || !isHere(s.sample[upper.at]!, 0)) continue;
        const [a, b] = [lower.at, lower.at + 1].map((i) => (isJoining(bridge) ? land(o, i) : heightOf(lower.way, i) ?? land(o, i))) as [number, number];
        const below = Math.max(a, b);
        // Two roads that are over each other in turns would never stop to rise.
        if (below + aboveOthers + thick > land(s, upper.at) + 15.5) { dropped.add(bridge); continue; }
        const deck = decks.get(s) ?? new Set<number>();
        decks.set(s, deck);
        for (const i of [upper.at, upper.at + 1]) {
          deck.add(i);
          const high = heightOf(upper.way, i) ?? land(s, i);
          if (high > below + aboveOthers + thick - 0.6) continue;
          tops.push([below + aboveOthers + thick, upper.way, i]);
          isDone = false;
        }
      }
      if (isDone) break;
      lift();
    }
    // Where there is not enough way for a bridge, one of both roads is left out, and the other one stays on the land.
    const before = dropped.size;
    for (const bridge of bridges) {
      const { upper: { way, at }, lower } = bridge;
      if (dropped.has(bridge) || (isLargeRoad(way) && isLargeRoad(lower.way))) continue;
      const s = ways[way]!;
      const isBad = s.x.some((_, i) => {
        if (i + 1 >= s.x.length || s.sample[i]! < 0 || s.sample[i + 1]! < 0 || Math.abs(s.along[i]! - s.along[at]!) > 70) return false;
        const long = Math.max(2.5, s.along[i + 1]! - s.along[i]!);
        const [up, hill] = [Math.abs(settled[way]![i + 1]! - settled[way]![i]!) / long, Math.abs(land(s, i + 1) - land(s, i)) / long];
        return up > (s.kind === 'ramp' ? tooSteep.ramp : tooSteep.road) && hill < up / 2;
      });
      if (isBad) dropped.add(bridge);
    }
    if (!release() && (dropped.size === before)) break;
  }
  const benches = benchesOf(ways, links, own, landAt, land);
  /** On a hill, a road does not lean to a side. It lies on a bench, as high as the upper one of its edges. */
  const highOf = (n: number, i: number): number | null => heightOf(n, i) ?? (benches[n]![i]! > 0.04 ? land(ways[n]!, i) + benches[n]![i]! : null);
  /** The heights do not change any more. */
  const highs = ways.map((s) => new Float64Array(s.x.length).fill(NaN));
  const highAt = (n: number, i: number) => {
    const known = highs[n]![i]!;
    return Number.isNaN(known) ? (highs[n]![i] = highOf(n, i) ?? land(ways[n]!, i)) : known;
  };
  endAtFirstHalf({ ways, ties });
  hideConflicts(ways, links, ties, bridges, own, highAt, (n, i) => land(ways[n]!, i));
  leaveOutCrooked(ways, links, own, highAt, landAt);
  const open: Lifted['mouths'] = mouths.flatMap((mouth) => {
    const s = mouth.way;
    if (s.hidden[mouth.atStart ? 0 : s.x.length - 2]) return [];
    const i = mouth.atStart ? 0 : s.x.length - 1;
    // Two roads at different heights do not meet.
    if (s.sample[i]! >= 0 && Math.abs(highAt(ways.indexOf(s), i) - own.heightAt(Math.round(s.sample[i]!))) > 1.2) return [];
    return s.sample[i]! >= first && s.sample[i]! < last ? [{ mouth, y: highOf(ways.indexOf(s), i) ?? land(s, i) + 0.03 }] : [];
  });
  dropLoose({ ways, links, ties, arms: met }, own, highAt);
  dropLinks({ ways, links, ties });
  clearLines(ways, own, highAt);
  const arms: Lifted['arms'] = ways.flatMap((s, n) => ([[s.start, 0, 1], [s.end, s.x.length - 1, -1]] as const).flatMap(([is, i, way]) => {
    if (is !== 'ring' || s.x.length < 2 || s.hidden[way > 0 ? 0 : i - 1] === 2) return [];
    const ring = ringOf(rings, s, i, way);
    return ring ? [{ ring, arm: armOf(s, way > 0, s.sample[i]! < 0 ? own.heightAt(ring.enter) : highOf(n, i) ?? land(s, i) + 0.03) }] : [];
  }));
  const parts: Raised[] = [];
  for (let n = 0; n < ways.length; n++) {
    const s = ways[n]!;
    const deck = decks.get(s);
    for (let i = 0; i < s.x.length - 1; i++) {
      if (s.sample[i]! < first || s.sample[i]! >= last || s.hidden[i]) continue;
      const [a, b] = [highOf(n, i), highOf(n, i + 1)];
      if (a === null && b === null) continue;
      const [low, end] = [land(s, i) - 1.7 * benches[n]![i]!, s.sample[i + 1]! >= 0 ? land(s, i + 1) - 1.7 * benches[n]![i + 1]! : land(s, i)];
      if (isInRoom(s, i, a ?? low, b ?? end, own)) {
        s.hidden[i] = 2;
        continue;
      }
      parts.push({ way: s, at: i, from: a ?? low + 0.03, to: b ?? end + 0.03, low, end, isDeck: Boolean(deck?.has(i) && deck.has(i + 1)) || isAbove(s, i, a ?? low, own) || isAbove(s, i + 1, b ?? end, own) });
    }
  }
  return { parts, above: [...new Set(found)].sort((a, b) => a - b), joined, arms, ...besideOwn(ways, own, highAt), mouths: open };
}
