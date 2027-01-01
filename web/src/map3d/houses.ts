import earcut from 'three/src/extras/lib/earcut.js';
import { chance } from '../ride/path';
import { isInside, type Points } from '../ride/tiles';
import { type Colour, hex, mix, parts, shaded, type SolidBuilder } from './solid';
import type { Building, Ground } from './tile';
import type { House } from './town';

// The models of all houses. Calm colours, and roofs that one likes to look at, because one sees them from above.

const plaster = ['#e9e0cd', '#e2d3b4', '#d8c3a5', '#cfd3c6', '#e6e2d8', '#c9d1d6', '#e3d2a8', '#d5b79f', '#d9c6b8', '#c7b299', '#dedbd2'].map(hex);
const old = ['#e4d6b8', '#d9c199', '#cfd4c4', '#e8e1d2', '#c8cfd2', '#d8b596', '#ddcda9', '#c9b7a8'].map(hex);
const tiles = ['#a4513a', '#964838', '#ab5b41', '#8c4636', '#b0654a', '#7b4a3f', '#6a6764', '#5d6166'].map(hex);
const flats = ['#ddd8cc', '#cfc8ba', '#c9d0d3', '#dccdb4', '#d3c1ac', '#c3cbc0'].map(hex);
const halls = ['#c9cfd2', '#b7c0c5', '#d5d3cb', '#c4c8bd', '#a9b6bf', '#cdc3b4'].map(hex);
const lids = ['#9aa0a3', '#a9aca9', '#8d9498', '#b1afa7', '#7f888d'].map(hex);
const [glass, dark, pale, brick]: [Colour, Colour, Colour, Colour] = [hex('#b9cad4'), hex('#6d757a'), hex('#c9ccca'), hex('#8d6a5a')];
const pick = (list: readonly Colour[], luck: number) => list[Math.floor((((luck * 97.3) % 1) + 1) % 1 * list.length)]!;

/** A box or a house at a place, with its own directions: u along its width and v along its depth. */
class Stand {
  private cos: number;
  private sin: number;
  constructor(private to: SolidBuilder, private x: number, private z: number, turn: number) { [this.cos, this.sin] = [Math.cos(turn), Math.sin(turn)]; }

  at(u: number, y: number, v: number): [number, number, number] {
    return [this.x + u * this.cos + v * this.sin, y, this.z - u * this.sin + v * this.cos];
  }

  /** Four walls. The lower edge of the first floor is at `y`, and the walls go down to `foot`. */
  walls(u0: number, u1: number, v0: number, v1: number, foot: number, y: number, top: number, colour: Colour, part: number): void {
    const wall = (a: [number, number], b: [number, number], shade: number) => {
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      this.to.face([...this.at(a[0], foot, a[1]), ...this.at(b[0], foot, b[1]), ...this.at(b[0], top, b[1]), ...this.at(a[0], top, a[1])], shaded(colour, shade), part, [0, foot - y, long, foot - y, long, top - y, 0, top - y]);
    };
    wall([u0, v1], [u1, v1], 1);
    wall([u1, v1], [u1, v0], 0.97);
    wall([u1, v0], [u0, v0], 1);
    wall([u0, v0], [u0, v1], 0.97);
  }

  top(u0: number, u1: number, v0: number, v1: number, y: number, colour: Colour, part: number = parts.roof): void {
    this.to.face([...this.at(u0, y, v1), ...this.at(u1, y, v1), ...this.at(u1, y, v0), ...this.at(u0, y, v0)], colour, part);
  }

  box(u0: number, u1: number, v0: number, v1: number, foot: number, top: number, colour: Colour): void {
    this.walls(u0, u1, v0, v1, foot, foot, top, shaded(colour, 0.92), parts.plain);
    this.top(u0, u1, v0, v1, top, colour, parts.plain);
  }

  /** A roof with its ridge along u. With `inset`, its ends lean, too. */
  ridge(wide: number, deep: number, y: number, rise: number, over: number, inset: number, colour: Colour, wall: Colour): void {
    const [u, v, w] = [wide / 2 + (inset ? over : over * 0.4), deep / 2 + over, Math.max(0, wide / 2 - inset)];
    const low = y - (rise * over) / (deep / 2);
    const [a, b, c, d, e, f] = [this.at(-u, low, v), this.at(u, low, v), this.at(u, low, -v), this.at(-u, low, -v), this.at(inset ? -w : -u, y + rise, 0), this.at(inset ? w : u, y + rise, 0)];
    this.to.face([...a, ...b, ...f, ...e], colour, parts.roof);
    this.to.face([...c, ...d, ...e, ...f], shaded(colour, 0.95), parts.roof);
    if (inset) {
      this.to.face([...b, ...c, ...f], colour, parts.roof);
      this.to.face([...d, ...a, ...e], colour, parts.roof);
      return;
    }
    const [hu, hv] = [wide / 2, deep / 2];
    this.to.face([...this.at(hu, y, hv), ...this.at(hu, y, -hv), ...this.at(hu, y + rise, 0)], wall, parts.plain);
    this.to.face([...this.at(-hu, y, -hv), ...this.at(-hu, y, hv), ...this.at(-hu, y + rise, 0)], wall, parts.plain);
  }
}

export function addHouse(to: SolidBuilder, { x, z, turn, width, depth, high, roof, look, shade }: House, low: number, ground: number, isNear: boolean): void {
  const s = new Stand(to, x, z, turn);
  const [u, v, foot, top] = [width / 2, depth / 2, low - 0.4, ground + high];
  const other = chance(x * 11, z * 11, 83);
  if (look === 'church') {
    const wall = pick(old, shade);
    s.walls(-u, u, -v, v, foot, ground, top, wall, parts.plain);
    s.ridge(width, depth, top, depth * 0.62, 0.5, 0, pick(tiles, shade), wall);
    const [a, t] = [depth * 0.27, high * 2.5];
    s.walls(u - 2 * a, u, -a, a, foot, ground, ground + t, shaded(wall, 1.03), parts.plain);
    const tip = s.at(u - a, ground + t + high * 1.5, 0);
    const corners = [[u - 2 * a - 0.4, a + 0.4], [u + 0.4, a + 0.4], [u + 0.4, -a - 0.4], [u - 2 * a - 0.4, -a - 0.4]] as const;
    corners.forEach(([cu, cv], i) => { const [nu, nv] = corners[(i + 1) % 4]!; to.face([...s.at(cu, ground + t, cv), ...s.at(nu, ground + t, nv), ...tip], hex('#5f7a74'), parts.plain); });
    return;
  }
  const isHall = look === 'hall';
  const wall = isHall ? pick(halls, shade) : look === 'flats' || look === 'school' ? pick(flats, shade) : look === 'row' ? pick(old, other) : pick(plaster, other);
  s.walls(-u, u, -v, v, foot, ground, top, wall, isHall ? parts.hall : look === 'shed' ? parts.plain : parts.wall);
  if (roof === 'flat') {
    const lid = pick(lids, other);
    s.top(-u, u, -v, v, top, lid);
    if (!isNear) return;
    // A low wall around the roof, and what stands on it
    const edge = look === 'shed' ? 0 : 0.5;
    if (edge) for (const [a, b, c, d] of [[-u, u, v - 0.35, v], [-u, u, -v, -v + 0.35], [-u, -u + 0.35, -v, v], [u - 0.35, u, -v, v]] as const) s.box(a, b, c, d, top, top + edge, shaded(wall, 0.96));
    if (look === 'flats') for (let at = -u + 9; at < u - 4; at += 18) s.box(at - 2, at + 2, -1.8, 1.8, top, top + 2.6, shaded(wall, 0.9));
    if (isHall) roofThings(s, u, v, top, shade, true);
    return;
  }
  const rise = look === 'shed' ? depth * 0.25 : isHall ? depth * 0.16 : depth * (look === 'row' ? 0.42 : 0.44);
  const colour = isHall ? pick(lids, other) : pick(tiles, chance(x * 13, z * 13, 84));
  s.ridge(width, depth, top, rise, look === 'row' ? 0.35 : 0.5, roof === 'hip' ? Math.min(width / 2 - 0.4, depth * 0.45) : 0, colour, wall);
  if (!isNear || look === 'shed' || isHall) return;
  // Chimneys and windows in the roof
  if (shade < 0.75) { const at = (shade - 0.35) * width * 0.8; s.box(at - 0.4, at + 0.4, depth * 0.1, depth * 0.1 + 0.8, top + rise * 0.6, top + rise + 0.9, brick); }
  if (look === 'row' && other > 0.35) for (const side of [-0.25, 0.25]) s.box(side * width - 0.7, side * width + 0.7, v * 0.45, v * 0.62, top + rise * 0.3, top + rise * 0.62, pale);
}

const wagons = [['#8a4a38', 0], ['#5d6a5c', 1], ['#7d7f80', 0], ['#4f5f73', 1], ['#9a7a4c', 0], ['#a9adab', 1]].map(([c, k]) => [hex(c as string), k as number] as const);
export function addWagon(to: SolidBuilder, { x, z, turn, luck }: { x: number; z: number; turn: number; luck: number }, y: number): void {
  const s = new Stand(to, x, z, turn);
  const [colour, kind] = wagons[Math.floor(luck * wagons.length)]!;
  s.box(-6.9, 6.9, -1.25, 1.25, y + 0.3, y + 1.2, hex('#3b3d3f'));
  // Open ones for coal and scrap, and closed ones
  s.box(-6.7, 6.7, -1.35, 1.35, y + 1.2, y + (kind ? 3.9 : 2.9), colour);
  if (!kind) s.top(-6.4, 6.4, -1.1, 1.1, y + 2.94, hex('#4a4640'), parts.plain);
}

/** Skylights in rows, and boxes for the air. */
function roofThings(s: Stand, u: number, v: number, top: number, shade: number, isWhole: boolean, isFree: (u: number, v: number) => boolean = () => true): void {
  if (shade < 0.62) for (let a = -v + 4; a < v - 3; a += 7.5) {
    let from: number | null = null;
    // A strip ends where the roof ends.
    for (let b = -u + 3; b <= u - 2; b += 3) {
      const isIn = b < u - 5 && (isWhole || (isFree(b, a) && isFree(b + 3, a) && isFree(b + 1.5, a + 1.2) && isFree(b + 1.5, a - 1.2)));
      if (isIn) from ??= b;
      else if (from !== null) { if (b - from > 5) s.box(from, b - 1, a - 0.75, a + 0.75, top, top + 0.55, glass); from = null; }
    }
  }
  const count = Math.min(14, Math.ceil((u * v) / 160));
  for (let k = 0; k < count; k++) {
    const [a, b] = [(chance(k, shade * 991, 91) - 0.5) * 2 * (u - 3), (chance(k, shade * 991, 92) - 0.5) * 2 * (v - 3)];
    if ([[-1.4, -1.1], [1.4, 1.1], [0, 0]].every(([p, q]) => isFree(a + p!, b + q!))) s.box(a - 1.3, a + 1.3, b - 1, b + 1, top, top + 1.5 + (k % 2) * 0.5, k % 3 ? pale : dark);
  }
}

/** A large building with its real outline. In the old middle of a town, the map joins whole blocks of houses to one outline: they get roofs around a yard. */
export function addBuilding(to: SolidBuilder, { rings, box, high, area }: Building, where: Ground, isDense: boolean, low: number, ground: number, isNear: boolean): void {
  const shade = chance(box[0], box[1], 95);
  const isOld = isDense && where !== 'works' && where !== 'rails' && where !== 'airfield' && high < 40 && (where !== 'shops' || shade < 0.8);
  const isHall = !isOld && (where === 'works' || where === 'shops' || where === 'rails' || where === 'airfield' || area > 9000);
  // The map only knows steps of twenty metres.
  const rough = high >= 60 ? 48 + 12 * shade : high >= 40 ? 27 + 9 * shade : isHall ? 8 + 5 * shade : isDense ? 14 + 4 * shade : 9.5 + 5 * shade;
  const tall = isHall ? rough : Math.round(rough / 3) * 3 + 0.5;
  const wall = isHall ? pick(halls, shade) : isOld ? pick(old, shade) : pick(flats, shade);
  const lid = isHall && shade > 0.9 ? hex('#a65c45') : pick(lids, shade);
  const [foot, top] = [low - 0.4, ground + tall];
  const inner: Points[] = [];
  let level = top;
  rings.forEach((ring, n) => {
    let turns = 0;
    let round = 0;
    for (let i = 0; i < ring.length; i += 2) { const k = (i + 2) % ring.length; turns += ring[i]! * ring[k + 1]! - ring[k]! * ring[i + 1]!; round += Math.hypot(ring[k]! - ring[i]!, ring[k + 1]! - ring[i + 1]!); }
    // The outer ring and the holes go round the other way.
    const isBack = turns > 0 === (n === 0);
    const line: Points = isBack ? Array.from({ length: ring.length / 2 }, (_, i) => [ring[ring.length - 2 - i * 2]!, ring[ring.length - 1 - i * 2]!]).flat() : [...ring];
    // How much room there is for a roof from one side to the other
    const room = (2 * area) / Math.max(1, round);
    const [ridge, back] = [Math.min(5.5, room * 0.45), Math.min(11, room * 0.9)];
    const hasYard = isOld && n === 0;
    const [up, yard] = [hasYard ? inset(line, ridge) : line, hasYard && room > 11 ? inset(line, back) : null];
    const rise = ridge * 0.72;
    if (hasYard && yard) level = top - 3.5;
    for (let i = 0; i < line.length; i += 2) {
      const k = (i + 2) % line.length;
      const [ax, az, bx, bz] = [line[i]!, line[i + 1]!, line[k]!, line[k + 1]!];
      const long = Math.hypot(bx - ax, bz - az);
      if (long < 0.05) continue;
      // Each front has another colour, because they are many houses.
      const front = isOld ? pick(old, chance(ax * 3, az * 3, 97)) : wall;
      to.face([ax, foot, az, bx, foot, bz, bx, top, bz, ax, top, az], shaded(front, 0.96 + 0.06 * Math.abs((bx - ax) / long)), isHall ? parts.hall : parts.wall, [0, foot - ground, long, foot - ground, long, tall, 0, tall]);
      if (!hasYard) continue;
      const colour = pick(tiles, chance(ax * 5, az * 5, 98));
      const [ux, uz, vx, vz] = [up[i]!, up[i + 1]!, up[k]!, up[k + 1]!];
      to.face([ax, top, az, bx, top, bz, vx, top + rise, vz, ux, top + rise, uz], colour, parts.roof);
      if (yard) to.face([ux, top + rise, uz, vx, top + rise, vz, yard[k]!, level, yard[k + 1]!, yard[i]!, level, yard[i + 1]!], shaded(colour, 0.9), parts.roof);
    }
    if (hasYard && !yard) level = top + rise;
    inner.push(yard ?? up);
  });
  const points = inner.flat();
  const holes = inner.slice(0, -1).reduce<number[]>((starts, ring) => [...starts, (starts.at(-1) ?? 0) + ring.length / 2], []);
  to.lid(points, earcut(points, holes.length ? holes : undefined, 2), level, isOld ? (level < top ? mix(lid, [140, 136, 120], 0.5) : pick(tiles, shade)) : lid, parts.roof);
  if (isOld && level < top) {
    // Smaller houses stand in the yard.
    const apart = 15;
    for (let a = Math.floor(box[0] / apart); a <= box[2] / apart; a++) for (let b = Math.floor(box[1] / apart); b <= box[3] / apart; b++) {
      const [luck, more] = [chance(a, b, 111), chance(a, b, 112)];
      const [x, z] = [(a + 0.35 + 0.3 * luck) * apart, (b + 0.35 + 0.3 * more) * apart];
      if (luck > 0.72 || ![[-6, -6], [6, -6], [6, 6], [-6, 6]].every(([p, q]) => isInside(inner, x + p!, z + q!))) continue;
      const s = new Stand(to, x, z, (luck < 0.36 ? 0 : Math.PI / 2) + chance(box[0], box[1], 113) * 3);
      const [u, v, tip] = [4 + 2.6 * more, 3.6 + 1.4 * luck, level + 1.5 + 3 * more];
      const front = pick(old, more);
      s.walls(-u, u, -v, v, level - 0.1, level, tip, front, parts.wall);
      if (more < 0.3) s.top(-u, u, -v, v, tip, pick(lids, luck));
      else s.ridge(u * 2, v * 2, tip, v * 0.75, 0.3, 0, pick(tiles, luck), front);
    }
  }
  if (!isNear || isOld) return;
  // Along the longest wall
  const outer = rings[0]!;
  let [best, turn] = [0, 0];
  for (let i = 0; i < outer.length; i += 2) {
    const k = (i + 2) % outer.length;
    const long = Math.hypot(outer[k]! - outer[i]!, outer[k + 1]! - outer[i + 1]!);
    if (long > best) [best, turn] = [long, Math.atan2(outer[i + 1]! - outer[k + 1]!, outer[k]! - outer[i]!)];
  }
  const [mx, mz] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  let [u, v] = [0, 0];
  for (let i = 0; i < outer.length; i += 2) {
    const [px, pz] = [outer[i]! - mx, outer[i + 1]! - mz];
    [u, v] = [Math.max(u, Math.abs(px * cos - pz * sin)), Math.max(v, Math.abs(px * sin + pz * cos))];
  }
  roofThings(new Stand(to, mx, mz, turn), u, v, top, isHall ? shade * 0.66 : 0.7 + shade * 0.3, false, (a, b) => isInside(rings, mx + a * cos + b * sin, mz - a * sin + b * cos));
}

/** The same ring some metres further in. Sharp corners do not go too far. */
function inset(line: Points, by: number): Points {
  const count = line.length / 2;
  return Array.from({ length: count }, (_, i) => {
    const at = (k: number) => [line[((i + k + count) % count) * 2]!, line[((i + k + count) % count) * 2 + 1]!] as const;
    const [[ax, az], [x, z], [bx, bz]] = [at(-1), at(0), at(1)];
    const [la, lb] = [Math.hypot(x - ax, z - az) || 1, Math.hypot(bx - x, bz - z) || 1];
    // Inside is on the left of each side, as seen from above.
    const [nx, nz] = [(z - az) / la + (bz - z) / lb, -(x - ax) / la - (bx - x) / lb];
    const long = nx * nx + nz * nz;
    const more = long < 0.6 ? 1.3 : 2 / long;
    return [x + nx * by * more, z + nz * by * more];
  }).flat();
}

const paints = ['#b23a2c', '#386ba3', '#cfd4d8', '#4a545e', '#8c979f', '#e4e6e7', '#3b6b54', '#22272c', '#c9b27a'].map(hex);
/** A car that is parked. */
export function addCar(to: SolidBuilder, x: number, z: number, turn: number, y: number, luck: number): void {
  const s = new Stand(to, x, z, turn);
  const paint = pick(paints, luck);
  s.box(-2.1, 2.1, -0.87, 0.87, y + 0.25, y + 0.95, paint);
  s.walls(-1.5, 1.05, -0.74, 0.74, y + 0.95, y + 0.95, y + 1.42, hex('#2c3a47'), parts.plain);
  s.top(-1.5, 1.05, -0.74, 0.74, y + 1.42, paint, parts.plain);
}
