import { type Path, step } from './path';
import type { MeshBuilder, ThingsBuilder, Tone } from './pieces';
import type { Circle } from './rings';
import { besidePoint, shoulderOf, sideTone } from './strips';
import type { Strand } from './net';
import type { Land, Line, Points } from './tiles';

// A roundabout on the way of the truck. The land is four times smaller than it is, so a ring of the map would be smaller than the truck.
// Here it gets a size that a truck can drive around. The land around it makes room, and the way of the truck goes around it.

export interface Ring {
  x: number;
  z: number;
  /** The radius on the map, and that of the middle of the lane here. */
  small: number;
  radius: number;
  /** Everything up to here was moved away from the middle. */
  reach: number;
  /** The samples whose places were changed, those at which the own road ends and begins again, and those on the ring itself. */
  from: number;
  to: number;
  open: number;
  close: number;
  enter: number;
  leave: number;
  /** The directions of both ends of the own road, from the middle. */
  arrives: number;
  leaves: number;
  /** The way of those who come towards the truck, from the end of the ring to its beginning: x, z, x, z ... */
  back: Float32Array;
}

/** Metres from the middle of the lane to its edges. */
export const half = 3.6;
/** Metres from the ring at which a road begins to get wider: the own one, and others. */
const [ownArm, otherArm] = [15, 7];
/** Metres from the middle of the truck's lane to the middle of its road. */
const lane = 1.7;

type Spot = [x: number, z: number];

/** Makes room for a ring: what is near its middle moves away from it, and what is further away than `reach` stays. */
export function moved({ x, z, small, radius, reach }: Pick<Ring, 'x' | 'z' | 'small' | 'radius' | 'reach'>, px: number, pz: number): Spot {
  const [dx, dz] = [px - x, pz - z];
  const far = Math.hypot(dx, dz);
  if (far >= reach || far < 1e-6) return [px, pz];
  const now = far < small ? (far / small) * radius : radius + ((far - small) / (reach - small)) * (reach - radius);
  return [x + (dx / far) * now, z + (dz / far) * now];
}

/** The land of a tile with room for some rings. Their own lines are gone, because the ring is drawn as one shape. */
export function withRings(land: Land, rings: readonly Ring[], boxOf: (points: Points) => Line['box']): Land {
  if (!rings.length) return land;
  const isNear = (b: Line['box']) => rings.some((r) => b[0] < r.x + r.reach && b[2] > r.x - r.reach && b[1] < r.z + r.reach && b[3] > r.z - r.reach);
  const move = (points: Points): Points => {
    const all: Points = [];
    for (let i = 0; i < points.length; i += 2) {
      let spot: Spot = [points[i]!, points[i + 1]!];
      // Long straight lines need corners where they are moved.
      if (i) {
        const [ax, az] = [points[i - 2]!, points[i - 1]!];
        const parts = isNear([Math.min(ax, spot[0]), Math.min(az, spot[1]), Math.max(ax, spot[0]), Math.max(az, spot[1])]) ? Math.ceil(Math.hypot(spot[0] - ax, spot[1] - az) / 8) : 1;
        for (let k = 1; k < parts; k++) all.push(...rings.reduce<Spot>((p, r) => moved(r, ...p), [ax + ((spot[0] - ax) * k) / parts, az + ((spot[1] - az) * k) / parts]));
      }
      spot = rings.reduce<Spot>((p, r) => moved(r, ...p), spot);
      all.push(...spot);
    }
    return all;
  };
  const lines = land.lines.flatMap((line): Line[] => {
    if (!isNear(line.box)) return [line];
    const { points } = line;
    const isRing = (i: number) => rings.some((r) => [i, i + 2].every((k) => Math.hypot(points[k]! - r.x, points[k + 1]! - r.z) < r.small * 1.3 + 0.6));
    const parts: Points[] = [];
    let now: Points | null = null;
    for (let i = 0; i + 2 < points.length; i += 2) {
      if (line.kind !== 'river' && line.kind !== 'stream' && line.kind !== 'rail' && isRing(i)) {
        now = null;
        continue;
      }
      if (now) now.push(points[i + 2]!, points[i + 3]!);
      else parts.push(now = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!]);
    }
    return parts.map((part) => { const all = move(part); return { ...line, points: all, box: boxOf(all) }; });
  });
  const areas = land.areas.map((area) => {
    if (!isNear(area.box)) return area;
    const all = area.rings.map((ring) => { const closed = move([...ring, ring[0]!, ring[1]!]); return closed.slice(0, -2); });
    return { ...area, rings: all, box: boxOf(all[0]!) };
  });
  return { ...land, lines, areas };
}

/** A soft line between two places with a direction at each end. */
function curve([ax, az]: Spot, [ux, uz]: Spot, [bx, bz]: Spot, [vx, vz]: Spot, parts: number): Spot[] {
  const pull = Math.hypot(bx - ax, bz - az);
  return Array.from({ length: parts }, (_, k): Spot => {
    const t = k / parts;
    const [p, q, r, s] = [2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, 3 * t ** 2 - 2 * t ** 3, t ** 3 - t ** 2];
    return [ax * p + ux * pull * q + bx * r + vx * pull * s, az * p + uz * pull * q + bz * r + vz * pull * s];
  });
}

/** Leads the way of the truck around a ring, against the clock as seen from above. The number of samples and their times stay the same. Null if there is no room for that. */
export function goAround(path: Path, circle: Circle): Ring | null {
  const { x, z } = circle;
  const radius = Math.max(15, circle.radius);
  const reach = radius + 34;
  const away = (i: number) => Math.hypot(path.x[i]! - x, path.z[i]! - z);
  const { raw } = path;
  let middle = -1;
  let best = circle.radius + 1.6;
  for (let i = 0; i < path.count; i++) {
    if (Math.abs(raw.x[i]! - x) > 40 || Math.abs(raw.z[i]! - z) > 40) continue;
    const far = Math.hypot(raw.x[i]! - x, raw.z[i]! - z);
    if (far < best) [best, middle] = [far, i];
  }
  if (middle < 0) return null;
  let [from, to] = [middle, middle];
  while (from > 0 && away(from) < reach) from--;
  while (to < path.count - 1 && away(to) < reach) to++;
  // At its first and its last place, the truck is loaded, and there is no time to go around anything.
  if (from <= path.first + 2 || to >= path.last - 2 || to - from > 60) return null;
  const angleOf = (way: 1 | -1) => {
    let i = way > 0 ? to : from;
    while (i !== middle && away(i) > radius + 14) i -= way;
    return Math.atan2(path.z[i]! - z, path.x[i]! - x);
  };
  const [arrives, leaves] = [angleOf(-1), angleOf(1)];
  const turnOf = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  /** A place on the lane of the truck, on its way to the middle or away from it. */
  const onArm = (angle: number, far: number, isIn: boolean): [Spot, Spot] => {
    const [ux, uz] = [Math.cos(angle), Math.sin(angle)];
    const [dx, dz] = isIn ? [-ux, -uz] : [ux, uz];
    return [[x + ux * far - dz * lane, z + uz * far + dx * lane], [dx, dz]];
  };
  const onRing = (angle: number): [Spot, Spot] => [[x + Math.cos(angle) * radius, z + Math.sin(angle) * radius], [Math.sin(angle), -Math.cos(angle)]];
  let turn = turnOf(arrives - leaves);
  if (turn < 0.35) turn += 2 * Math.PI;
  const side = Math.min(10 / radius, turn * 0.42);
  const [first, last] = [arrives - side, arrives - turn + side];
  const directionAt = (i: number): Spot => {
    const [a, b] = [Math.max(0, i - 1), Math.min(path.count - 1, i + 1)];
    const [dx, dz] = [path.x[b]! - path.x[a]!, path.z[b]! - path.z[a]!];
    const long = Math.hypot(dx, dz) || 1;
    return [dx / long, dz / long];
  };
  // Those who come from the other side go around the other part of the ring.
  const backTurn = 2 * Math.PI - turn < 0.35 ? 4 * Math.PI - turn : 2 * Math.PI - turn;
  const backSide = Math.min(10 / radius, backTurn * 0.42);
  const [near, far] = [radius + half + ownArm, radius + half + ownArm + 1];
  const [backFirst, backLast] = [leaves - backSide, leaves - backTurn + backSide];
  const backAround = Math.max(1, Math.ceil(((backFirst - backLast) * radius) / 1.5));
  const back = [
    ...curve(...onArm(leaves, near, true), ...onRing(backFirst), 12),
    ...Array.from({ length: backAround }, (_, k) => onRing(backFirst + ((backLast - backFirst) * k) / backAround)[0]),
    ...curve(...onRing(backLast), ...onArm(arrives, near, false), 12), onArm(arrives, near, false)[0],
  ];
  const [inside, outside] = [onArm(arrives, far, true), onArm(leaves, far, false)];
  const [close1, close2] = [onArm(arrives, near, true), onArm(leaves, near, false)];
  const [enters, exits] = [onRing(first), onRing(last)];
  const around = Math.max(1, Math.ceil(((first - last) * radius) / 1.5));
  const line: Spot[] = [];
  const marks: number[] = [];
  const add = (spots: Spot[]) => { line.push(...spots); marks.push(line.length); };
  add(curve([path.x[from]!, path.z[from]!], directionAt(from), ...inside, 14));
  add([inside[0]]);
  add(curve(...close1, ...enters, 12));
  add(Array.from({ length: around }, (_, k) => onRing(first + ((last - first) * k) / around)[0]));
  add(curve(...exits, ...close2, 12));
  add([close2[0]]);
  add([...curve(...outside, [path.x[to]!, path.z[to]!], directionAt(to), 14), [path.x[to]!, path.z[to]!]]);
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  const long = along.at(-1)!;
  const sampleOf = (mark: number) => from + (along[marks[mark]!]! / long) * (to - from);
  const [fromX, fromZ] = [new Float64Array(to - from + 1), new Float64Array(to - from + 1)];
  for (let i = from, k = 1; i <= to; i++) {
    const goal = ((i - from) / (to - from)) * long;
    while (k < line.length - 1 && along[k]! < goal) k++;
    const t = Math.max(0, Math.min(1, (goal - along[k - 1]!) / (along[k]! - along[k - 1]! || 1)));
    fromX[i - from] = line[k - 1]![0] + (line[k]![0] - line[k - 1]![0]) * t;
    fromZ[i - from] = line[k - 1]![1] + (line[k]![1] - line[k - 1]![1]) * t;
  }
  path.x.set(fromX, from);
  path.z.set(fromZ, from);
  return { x, z, small: circle.radius, radius, reach, from, to, open: Math.floor(sampleOf(1)), close: Math.ceil(sampleOf(5)), enter: Math.round(sampleOf(2)), leave: Math.round(sampleOf(3)), arrives, leaves, back: Float32Array.from(back.flat()) };
}

/** Whether another road ends here, because the ring begins. */
export const isAtRing = (rings: readonly Ring[], x: number, z: number): Ring | undefined => rings.find((r) => Math.hypot(x - r.x, z - r.z) < r.radius + half + otherArm);

/** Whether two directions from the middle of a ring are so close that the map means one road there, with a line for each way. */
export const isSameArm = (a: number, b: number) => Math.abs((((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) < 0.62;

/** Where a car is that comes towards the truck, from 0 at the end of the ring to 1 at its beginning. */
export function onBack({ back }: Pick<Ring, 'back'>, share: number): { x: number; z: number; dx: number; dz: number } {
  const count = back.length / 2;
  const at = Math.max(0, Math.min(count - 1.001, share * (count - 1)));
  const i = Math.floor(at);
  const [ax, az, bx, bz] = [back[i * 2]!, back[i * 2 + 1]!, back[i * 2 + 2]!, back[i * 2 + 3]!];
  const long = Math.hypot(bx - ax, bz - az) || 1;
  return { x: ax + (bx - ax) * (at - i), z: az + (bz - az) * (at - i), dx: (bx - ax) / long, dz: (bz - az) / long };
}

/** Whether the own road is not drawn here, because the ring is. */
export const isRound = (rings: readonly Ring[], sample: number): boolean => rings.some((r) => sample > r.open && sample < r.close);

/** A road that comes to a ring: both corners of its end, their height, and how it looks. */
export interface Arm { left: Spot; right: Spot; high: number; isOwn: boolean; tone: Tone }

/** The end of another road at a ring. */
export function armOf(way: Strand, atStart: boolean, high: number): Arm {
  const i = atStart ? 0 : way.x.length - 1;
  return { left: besidePoint(way, i, -way.width / 2), right: besidePoint(way, i, way.width / 2), high, isOwn: false, tone: way.kind === 'track' ? 'track' : 'asphalt' };
}

/** Draws a ring with its island and the ends of all roads that come to it. */
export function addRing(mesh: MeshBuilder, things: ThingsBuilder, ring: Ring, arms: readonly Arm[], high: number, isTown: boolean, x0: number, z0: number): void {
  type Corner = [number, number, number];
  const [x, z] = [ring.x - x0, ring.z - z0];
  const [inner, outer] = [ring.radius - half, ring.radius + half];
  const at = (angle: number, far: number, up = 0): Corner => [x + Math.cos(angle) * far, high + up, z + Math.sin(angle) * far];
  const triangle = (a: Corner, b: Corner, c: Corner, of: Tone) => {
    const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (Math.abs(up) > 1e-6) mesh.add(up > 0 ? [...a, ...b, ...c] : [...a, ...c, ...b], [0, 1, 2], of);
  };
  const quad = (a: Corner, b: Corner, c: Corner, d: Corner, of: Tone) => { triangle(a, b, c, of); triangle(a, c, d, of); };
  /** Something that stands up, seen from both sides. */
  const wall = (a: Corner, b: Corner, up: number, of: Tone) => { const [c, d]: [Corner, Corner] = [[b[0], b[1] + up, b[2]], [a[0], a[1] + up, a[2]]]; mesh.quad(a, b, c, d, of); mesh.quad(b, a, d, c, of); };
  const wide = shoulderOf(isTown);
  const flare = (arm: Arm) => (arm.isOwn ? 5 : 3.4);

  const gates = arms.map((arm) => {
    const [mx, mz] = [(arm.left[0] + arm.right[0]) / 2 - ring.x, (arm.left[1] + arm.right[1]) / 2 - ring.z];
    const angle = Math.atan2(mz, mx);
    const long = Math.hypot(arm.left[0] - arm.right[0], arm.left[1] - arm.right[1]);
    // Which corner is at the larger angle
    const cross = mx * (arm.right[1] - ring.z) - mz * (arm.right[0] - ring.x);
    const [less, more] = cross > 0 ? [arm.left, arm.right] : [arm.right, arm.left];
    return { arm, angle, open: (long / 2 + flare(arm)) / outer, less, more };
  });
  const turnTo = (a: number, b: number) => { const d = (((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI; return d; };
  const isOpen = (angle: number, but?: unknown) => gates.some((g) => g !== but && Math.abs(turnTo(angle, g.angle)) < g.open);

  const count = 44;
  for (let k = 0; k < count; k++) {
    const [a, b] = [(k / count) * 2 * Math.PI, ((k + 1) / count) * 2 * Math.PI];
    quad(at(a, inner), at(a, outer), at(b, outer), at(b, inner), 'asphalt');
    // The island: a kerb, and grass that is a little higher in the middle
    wall(at(a, inner), at(b, inner), 0.16, 'concrete');
    quad(at(a, inner - 0.35, 0.16), at(a, inner, 0.16), at(b, inner, 0.16), at(b, inner - 0.35, 0.16), 'concrete');
    quad(at(a, inner * 0.5, 0.75), at(a, inner - 0.35, 0.16), at(b, inner - 0.35, 0.16), at(b, inner * 0.5, 0.75), 'verge');
    if (k % 2 === 0) triangle(at(a, 0, 1), at(a, inner * 0.5, 0.75), at(((k + 2) / count) * 2 * Math.PI, inner * 0.5, 0.75), 'verge');
    if (isOpen((a + b) / 2)) continue;
    quad(at(a, outer), at(a, outer + wide), at(b, outer + wide), at(b, outer), sideTone(isTown));
    quad(at(a, outer + wide), at(a, outer + wide + 1.4, -0.75), at(b, outer + wide + 1.4, -0.75), at(b, outer + wide), 'bank');
    // The line at the edge
    quad(at(a, outer - 0.5, 0.03), at(a, outer - 0.34, 0.03), at(b, outer - 0.34, 0.03), at(b, outer - 0.5, 0.03), 'line');
  }

  for (const gate of gates) {
    const { arm, angle, open, less, more } = gate;
    const rows = 6;
    const end = ([px, pz]: Spot): Corner => [px - x0, arm.high, pz - z0];
    const sides = ([[less, angle - open], [more, angle + open]] as const).map(([corner, on]) => {
      const [a, b] = [end(corner), at(on, outer - 0.3)];
      // Straight ahead to the ring first, and then around the corner
      const far = Math.hypot(corner[0] - ring.x, corner[1] - ring.z);
      const share = (outer + 0.8) / far;
      const c: Corner = [x + (corner[0] - ring.x) * share, high, z + (corner[1] - ring.z) * share];
      return Array.from({ length: rows + 1 }, (_, k): Corner => { const t = k / rows; const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t * t]; return [a[0] * p + c[0] * q + b[0] * r, a[1] + (b[1] - a[1]) * Math.min(1, t * 1.4) - 0.01, a[2] * p + c[2] * q + b[2] * r]; });
    }) as [Corner[], Corner[]];
    for (let k = 0; k < rows; k++) {
      quad(sides[0][k]!, sides[1][k]!, sides[1][k + 1]!, sides[0][k + 1]!, arm.tone);
      for (const [n, line] of sides.entries()) {
        const [a, b] = [line[k]!, line[k + 1]!];
        const angleOf = (p: Corner) => Math.atan2(p[2] - z, p[0] - x);
        const far = Math.hypot((a[0] + b[0]) / 2 - x, (a[2] + b[2]) / 2 - z);
        if (far < outer + 1.5 && isOpen(angleOf(b), gate)) continue;
        const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
        const long = Math.hypot(dx, dz) || 1;
        const other = sides[1 - n]![k]!;
        const s = Math.sign(-dz * (a[0] - other[0]) + dx * (a[2] - other[2])) || 1;
        const out = (p: Corner, by: number, down: number): Corner => [p[0] - (dz / long) * s * by, p[1] - down, p[2] + (dx / long) * s * by];
        quad(a, b, out(b, wide, 0), out(a, wide, 0), sideTone(isTown));
        quad(out(a, wide, 0), out(b, wide, 0), out(b, wide + 1.3, 0.75), out(a, wide + 1.3, 0.75), 'bank');
      }
    }
    // Who comes in waits at a dashed line. That is on the right half of each road.
    const dashes = Math.floor((open * 0.75 * outer) / 1.1);
    for (let k = 0; k < dashes; k++) {
      const [a, b] = [angle - ((k * 1.1 + 0.25) / outer), angle - ((k * 1.1 + 0.85) / outer)];
      quad(at(a, outer + 0.15, 0.03), at(a, outer + 0.6, 0.03), at(b, outer + 0.6, 0.03), at(b, outer + 0.15, 0.03), 'line');
    }
  }
  // Something green in the middle
  things.add('leafy', x, high + 0.8, z, ring.x % 6, 4.6, 6.4, 4.6, Math.abs(ring.x * 0.37) % 1);
  for (let k = 0; k < 5; k++) { const p = at((k / 5) * 2 * Math.PI + ring.z, inner * 0.55); things.add('bush', p[0], high + 0.55, p[2], k, 1.9, 1.3, 1.9, (k * 0.31) % 1); }
}

/** How many samples before and after a ring the road rises or falls to its height. */
export const flattens = 60 / step;
