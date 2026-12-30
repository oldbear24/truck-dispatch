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
  const path: Path = { frame, count, first, last, raw, x: new Float64Array(count), z: new Float64Array(count), real: new Float64Array(count), driven: new Float64Array(count) };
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
  return path;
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
