import type { RoutePoint } from '../api';

// Where the truck is, as plain numbers. The game is four times as fast as real time. So that the truck does not race, the land
// around the road is drawn four times smaller than it is, like on a model railway, while the truck, the road itself, trees and houses
// have their real size. The truck then passes every town and river at the right moment, and its speed on the screen is its real one.

/** How many times faster the game is, and smaller the land. */
export const shorter = 4;
/** Metres on the screen between two samples of the path. */
export const step = 4;
/** The map tiles with all details. */
export const zoom = 12;

/** How places on the map become metres on the screen: X to the east and Z to the south, counted from a corner of a tile. */
export interface Frame { left: number; top: number; /** Of one tile. */ size: number }

/** The way of the truck in even steps, with soft bends. */
export interface Path {
  frame: Frame;
  count: number;
  /** Where the truck begins and ends. The road goes on there, but no time passes. */
  first: number;
  last: number;
  x: Float64Array;
  z: Float64Array;
  /** The same without soft bends, as the route planner gave it. */
  raw: { x: Float64Array; z: Float64Array };
  /** How far a sample was moved to make room in a hairpin bend, in metres. */
  moved: Float64Array;
  /** Real metres since the start. */
  real: Float64Array;
  /** Driving time since the start, in milliseconds of the game. */
  driven: Float64Array;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const around = 40_075_016.7;

/** The place in tiles of the map, such as 2211.4 and 1387.9. */
export function tileOf([lon, lat]: readonly [number, number, ...unknown[]]): [x: number, y: number] {
  const all = 2 ** zoom;
  return [((lon + 180) / 360) * all, ((1 - Math.asinh(Math.tan(radians(lat))) / Math.PI) / 2) * all];
}

export const toScreen = ({ left, top, size }: Frame, place: readonly [number, number, ...unknown[]]): [x: number, z: number] => {
  const [x, y] = tileOf(place);
  return [(x - left) * size, (y - top) * size];
};

/** How far bends are drawn out, in samples: more on a motorway, and less in a town, where the truck turns at a corner. */
const softness = (kmh: number) => Math.max(1.8, Math.min((kmh / 85) * 9, 9));

/** Samples of the road before the start and behind the end that one sees while the truck stands there. */
export const seenMore = 60;

/** `more` samples come in front of the way and behind it. */
export function createPath(route: readonly RoutePoint[], more = 0): Path {
  const middle = route[Math.floor(route.length / 2)]!;
  const size = (around * Math.cos(radians(middle[1]))) / 2 ** zoom / shorter;
  const [startX, startY] = tileOf(route[0]!);
  const frame: Frame = { left: Math.floor(startX), top: Math.floor(startY), size };

  const points = route.map((p) => toScreen(frame, p));
  const along = [0];
  const real = [0];
  points.slice(1).forEach(([x, z], i) => {
    const long = Math.hypot(x - points[i]![0], z - points[i]![1]);
    along.push(along[i]! + long);
    // The map is a little larger in the north, and the real distance knows nothing about that.
    real.push(real[i]! + (long * shorter * Math.cos(radians((route[i]![1] + route[i + 1]![1]) / 2))) / Math.cos(radians(middle[1])));
  });

  const inner = Math.max(2, Math.floor(along.at(-1)! / step) + 1);
  const count = inner + 2 * more;
  const [first, last] = [more, more + inner - 1];
  const raw = { x: new Float64Array(count), z: new Float64Array(count) };
  const path: Path = { frame, count, first, last, raw, moved: new Float64Array(count), x: new Float64Array(count), z: new Float64Array(count), real: new Float64Array(count), driven: new Float64Array(count) };
  const soft = new Float64Array(count);
  let k = 1;
  for (let i = first; i <= last; i++) {
    const at = (i - first) * step;
    while (k < along.length - 1 && along[k]! < at) k++;
    const long = along[k]! - along[k - 1]! || 1;
    const t = Math.min(1, (at - along[k - 1]!) / long);
    const mix = (a: number, b: number) => a + (b - a) * t;
    const [a, b] = [route[k - 1]!, route[k]!];
    raw.x[i] = mix(points[k - 1]![0], points[k]![0]);
    raw.z[i] = mix(points[k - 1]![1], points[k]![1]);
    path.real[i] = mix(real[k - 1]!, real[k]!);
    path.driven[i] = mix(a[2], b[2]);
    soft[i] = softness(((real[k]! - real[k - 1]!) / Math.max(1, b[2] - a[2])) * 3600);
  }
  // Before the start and after the end, the road goes on straight until the streets are known, see extend.ts.
  for (const [from, to, inner] of [[first - 1, -1, first + 1], [last + 1, count, last - 1]] as const) {
    const edge = from < to ? last : first;
    for (let i = from; i !== to; i += Math.sign(to - from)) {
      const far = Math.abs(i - edge);
      raw.x[i] = raw.x[edge]! + (raw.x[edge]! - raw.x[inner]!) * far;
      raw.z[i] = raw.z[edge]! + (raw.z[edge]! - raw.z[inner]!) * far;
      path.real[i] = path.real[edge]!;
      path.driven[i] = path.driven[edge]!;
      soft[i] = 1.8;
    }
  }
  // Two rounds of a plain average are nearly as soft as a bell curve.
  const wide = average(soft, () => 12);
  // The truck stands at the first and at the last place, so they stay where they are.
  const reach = (i: number) => Math.min(wide[i]!, i < first || i > last ? Infinity : Math.min(i - first, last - i));
  for (const axis of ['x', 'z'] as const) path[axis].set(average(average(raw[axis], reach), reach));
  path.moved.set(openBends(path));
  return path;
}

/** The smallest radius of a bend to the left and to the right, in metres. The other lane is inside of a bend to the left, so that needs more room. */
const tightest = { left: 12, right: 9 } as const;
/** Between the lanes of two arms that go in opposite directions beside each other, when the other lanes or the right edges look at each other. */
const apart = { left: 25, right: 18 } as const;
/** In so many samples a bend that turns by at least so many degrees is a hairpin. */
const [bendLong, hairpin] = [16, 115];

/** How far two samples are from each other in a bend that is just wide enough, for so many samples from one to the other. */
const bends = [3, 6].map((wide) => { const [left, right] = [tightest.left, tightest.right].map((r) => 2 * r * Math.sin(Math.min(Math.PI / 2, (wide * step) / 2 / r))) as [number, number]; return { wide, left, right }; });

// The steps of `openBends` for some samples of the way, from one to another. They run many hundred times before the first picture, and small
// functions without lists get fast far sooner than a large one.

/** How much the way turns at a sample, in radians. */
function turnAt(x: Float64Array, z: Float64Array, i: number): number {
  const ax = x[i]! - x[i - 1]!, az = z[i]! - z[i - 1]!, bx = x[i + 1]! - x[i]!, bz = z[i + 1]! - z[i]!;
  return Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
}

/** Whether the way turns to the right between two samples. */
function isRightTurn(x: Float64Array, z: Float64Array, i: number, k: number): boolean {
  let rights = 0, lefts = 0;
  for (let n = i + 1; n < k; n++) {
    const across = (x[n]! - x[n - 1]!) * (z[n + 1]! - z[n]!) - (z[n]! - z[n - 1]!) * (x[n + 1]! - x[n]!);
    if (across > 0) rights++;
    else if (across < 0) lefts++;
  }
  // Only if it turns to both sides, one has to know by how much. That takes far longer.
  if (rights + lefts === k - i - 1 && (!rights || !lefts)) return rights > 0;
  let turn = 0;
  for (let n = i + 1; n < k; n++) turn += turnAt(x, z, n);
  return turn > 0;
}

/** Pushes two samples apart, or together if they are too far away. Those at both ends stay. */
function push(x: Float64Array, z: Float64Array, from: number, to: number, i: number, k: number, want: number, power: number): void {
  const dx = x[k]! - x[i]!, dz = z[k]! - z[i]!;
  const far = Math.sqrt(dx * dx + dz * dz) || 1e-6;
  const by = (((want - far) / far) * power) / 2;
  if (i > from) { x[i] = x[i]! - dx * by; z[i] = z[i]! - dz * by; }
  if (k < to) { x[k] = x[k]! + dx * by; z[k] = z[k]! + dz * by; }
}

/** Finds samples on two arms that are close enough to matter in the next rounds, one pair after the other. Tells how long the list is. */
function findPairs(x: Float64Array, z: Float64Array, from: number, to: number, pairs: Int32Array): number {
  const seen = apart.left + 8;
  let used = 0;
  for (let i = from; i <= to; i++) {
    const end = Math.min(to, i + 60);
    for (let k = i + 8; k <= end; k++) {
      const dx = x[k]! - x[i]!, dz = z[k]! - z[i]!;
      const far = Math.sqrt(dx * dx + dz * dz);
      if (far < seen) { pairs[used++] = i; pairs[used++] = k; }
      // The next samples cannot be close, either.
      else k += Math.floor((far - seen) / (step * 2));
    }
  }
  return used;
}

/** Keeps the samples about as far from each other as they are elsewhere. */
function keepSteps(x: Float64Array, z: Float64Array, from: number, to: number): void {
  for (let i = from; i < to; i++) {
    const dx = x[i + 1]! - x[i]!, dz = z[i + 1]! - z[i]!;
    const far = Math.sqrt(dx * dx + dz * dz);
    if (far < step * 0.85) push(x, z, from, to, i, i + 1, step * 0.85, 0.8);
    else if (far > step * 1.4) push(x, z, from, to, i, i + 1, step * 1.4, 0.8);
  }
}

/** Makes bends wide enough. */
function widen(x: Float64Array, z: Float64Array, from: number, to: number, wide: number, left: number, right: number): void {
  for (let i = from; i + wide <= to; i++) {
    const k = i + wide;
    const dx = x[k]! - x[i]!, dz = z[k]! - z[i]!;
    const far = dx * dx + dz * dz;
    if (far >= left * left) continue;
    const least = isRightTurn(x, z, i, k) ? right : left;
    if (far < least * least) push(x, z, from, to, i, k, least, 0.35);
  }
}

/** Moves arms that go in opposite directions apart. */
function moveApart(x: Float64Array, z: Float64Array, from: number, to: number, pairs: Int32Array, used: number): void {
  const [wideLeft, wideRight] = [apart.left, apart.right];
  for (let n = 0; n < used; n += 2) {
    const i = pairs[n]!, k = pairs[n + 1]!;
    const dx = x[k]! - x[i]!, dz = z[k]! - z[i]!;
    const far = dx * dx + dz * dz;
    if (far > wideLeft * wideLeft) continue;
    const ax = x[i + 1]! - x[i - 1]!, az = z[i + 1]! - z[i - 1]!;
    const least = ax * dz - az * dx > 0 ? wideRight : wideLeft;
    if (far < least * least && ax * (x[k + 1]! - x[k - 1]!) + az * (z[k + 1]! - z[k - 1]!) < 0) push(x, z, from, to, i, k, least, 0.25);
  }
}

/** Lets each sample go back to its old place a little. */
function goBack(line: Float64Array, old: Float64Array, from: number, back: Float64Array): void {
  for (let n = 0; n < old.length; n++) line[from + n] = line[from + n]! + (old[n]! - line[from + n]!) * back[n]!;
}

/**
 * The bends of a slip road at a motorway are wide enough in reality, and it leads over or under itself. If one gave it more room, it would
 * wind like a snake. Nobody drives fast close to a hairpin bend, and there a road never crosses itself.
 */
function isSlipRoad({ x, z, real, driven, first, last }: Path, from: number, to: number): boolean {
  for (let i = Math.max(first, from - 20); i + 6 <= Math.min(last, to + 20); i += 3) {
    if (((real[i + 6]! - real[i]!) / Math.max(1, driven[i + 6]! - driven[i]!)) * 3600 > slipFrom) return true;
  }
  // How far it turns to one side before it turns back
  let round = 0, back = 0;
  for (let i = from; i <= to; i++) {
    const turn = turnAt(x, z, i);
    if (turn * round >= 0) { round += turn + back; back = 0; } else back += turn;
    if (Math.abs(back) > 0.25) { round = back; back = 0; }
    if (Math.abs(round) > (slipTurn * Math.PI) / 180) return true;
  }
  for (let i = from; i < to; i++) for (let k = i + 6; k < to; k++) {
    const dx = x[k]! - x[i]!, dz = z[k]! - z[i]!;
    const far = Math.sqrt(dx * dx + dz * dz);
    if (far > step * 3) { k += Math.floor((far - step * 3) / (step * 1.5)); continue; }
    const ax = x[i + 1]! - x[i]!, az = z[i + 1]! - z[i]!, bx = x[k + 1]! - x[k]!, bz = z[k + 1]! - z[k]!;
    const across = ax * bz - az * bx;
    const s = (dx * bz - dz * bx) / across, t = (dx * az - dz * ax) / across;
    // Both arms of a narrow hairpin bend can touch each other, but almost in one direction.
    if (s >= 0 && s < 1 && t >= 0 && t < 1 && Math.abs(across) > 0.6 * Math.sqrt((ax * ax + az * az) * (bx * bx + bz * bz))) return true;
  }
  return false;
}
/** In km/h, and in degrees. */
const [slipFrom, slipTurn] = [70, 254];

/**
 * Makes room in hairpin bends. The land is four times smaller than it is and the road is not, so there both arms of a road would lie on each
 * other. The bend gets as wide as the road needs it, and the arms go apart, softly over some samples. Tells how far each sample was moved.
 */
function openBends(path: Path): Float64Array {
  const { x, z, count, first, last } = path;
  const moved = new Float64Array(count);
  const turns = new Float64Array(count);
  for (let i = first + 1; i < last; i++) turns[i] = turnAt(x, z, i);
  const zones: [from: number, to: number][] = [];
  let sum = 0;
  for (let i = first + 1; i < last; i++) {
    sum += turns[i]! - (i - bendLong > first ? turns[i - bendLong]! : 0);
    if (Math.abs(sum) < (hairpin * Math.PI) / 180) continue;
    const [from, to] = [Math.max(first + 2, i - bendLong - 34), Math.min(last - 2, i + 34)];
    if (zones.length && from <= zones.at(-1)![1]) zones.at(-1)![1] = to;
    else zones.push([from, to]);
  }
  for (const [from, to] of zones) {
    if (isSlipRoad(path, from, to)) continue;
    const [ox, oz] = [x.slice(from, to + 1), z.slice(from, to + 1)];
    const long = to - from + 1;
    const pairs = new Int32Array(long * 2 * 53);
    let used = 0;
    // Whatever needs no room goes back to its place, and both ends of the zone never leave it.
    const back = Float64Array.from({ length: long }, (_, n) => 0.012 + 0.2 * Math.max(0, 1 - Math.min(n, long - 1 - n) / 8));
    for (let round = 0; round < 260; round++) {
      if (round % 4 === 0) used = findPairs(x, z, from, to, pairs);
      keepSteps(x, z, from, to);
      for (const { wide, left, right } of bends) widen(x, z, from, to, wide, left, right);
      moveApart(x, z, from, to, pairs, used);
      if (round < 220) {
        goBack(x, ox, from, back);
        goBack(z, oz, from, back);
      }
    }
    const reach = (i: number) => Math.min(1.2, i, long - 1 - i);
    for (const axis of [x, z]) axis.set(average(axis.slice(from, to + 1), reach), from);
    for (let i = from; i <= to; i++) moved[i] = Math.hypot(x[i]! - ox[i - from]!, z[i]! - oz[i - from]!);
  }
  return moved;
}

/** The mean of the values around each one. At both ends the reach gets shorter, so that the ends stay where they are. */
export function average(values: Float64Array, reach: (i: number) => number): Float64Array {
  const sums = new Float64Array(values.length + 1);
  values.forEach((v, i) => { sums[i + 1] = sums[i]! + v; });
  /** The sum up to any point between two values. */
  const upTo = (at: number) => {
    const i = Math.min(values.length - 1, Math.floor(at));
    return sums[i]! + (values[i] ?? 0) * (at - i);
  };
  return values.map((_, i) => {
    const r = Math.min(reach(i), i, values.length - 1 - i) + 0.5;
    return (upTo(i + 0.5 + r) - upTo(i + 0.5 - r)) / (2 * r);
  });
}

/** The sample that the truck has reached after some driving time, with a fraction. */
export function sampleAt({ driven, first, last }: Path, time: number): number {
  if (time <= driven[first]!) return first;
  if (time >= driven[last]!) return last;
  let [low, high] = [first, last];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (driven[middle]! <= time) low = middle;
    else high = middle;
  }
  return low + (time - driven[low]!) / (driven[high]! - driven[low]! || 1);
}

/** The planned speed changes at once. A truck needs this long before and after such a change, in milliseconds of the game. */
export const ease = 7000 * shorter;
const looks = 28;

/** Where the truck is on the screen: the mean of a short time, so that it brakes and speeds up softly. */
export function placeAt(path: Path, time: number): number {
  let sum = 0;
  for (let i = 0; i < looks; i++) sum += sampleAt(path, time + ((i + 0.5) / looks - 0.5) * 2 * ease);
  return sum / looks;
}

/** What the driver sees on the dashboard, in km/h. */
export function speedAt(path: Path, time: number): number {
  const [a, b] = [placeAt(path, time - 2000), placeAt(path, time + 2000)];
  return ((realAt(path, b) - realAt(path, a)) / 4000) * 3600;
}

const between = (values: Float64Array, at: number) => {
  const i = Math.max(0, Math.min(Math.floor(at), values.length - 2));
  return values[i]! + (values[i + 1]! - values[i]!) * (at - i);
};
export const realAt = ({ real }: Path, at: number) => between(real, at);

export interface Spot { x: number; z: number; /** Where the road leads, as a direction of length 1. */ dx: number; dz: number }

/** A point of the way. Before the start and after the end it goes on straight. */
export function spotAt({ x, z }: Path, at: number): Spot {
  const [ax, az, bx, bz] = [between(x, at - 0.6), between(z, at - 0.6), between(x, at + 0.6), between(z, at + 0.6)];
  const long = Math.hypot(bx - ax, bz - az) || 1;
  return { x: between(x, at), z: between(z, at), dx: (bx - ax) / long, dz: (bz - az) / long };
}

/** A repeatable value from 0 to 1 for a place, so that every tree looks the same each time one comes by. */
export function chance(a: number, b: number, c = 0): number {
  let h = (Math.imul(Math.round(a) | 0, 374761393) + Math.imul(Math.round(b) | 0, 668265263) + Math.imul(c | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
