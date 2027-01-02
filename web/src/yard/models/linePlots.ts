import type { Nature } from '../outside';
import { plotSize } from '../plan';
import type { BuildingLevel } from '../plots';
import { addBuilding } from './buildings';
import type { Builder, Point, Vec } from './kit';
import { barrel, bollard, lampPost, matt, pallet, pane, roofUnit, wallLamp } from './props';
import type { LandKind } from './works';

// What stands on the plots of an own siding, hangar or berth: the shed for goods, and what keeps energy from cheap days. The office is the one of the yard.
// The middle of a plot is the origin, and its front looks along Z.

const coat = { gloss: 0.4 };
const plain = { gloss: 0.2 };
const tin = { gloss: 0.5, metal: 0.3 };
const lit = { gloss: 0.4, glow: '#ffffff', glowPower: 0.3 };
const yellow = '#ffb81c';
const base = 0.1;
/** Each of the three has a colour of its own, as on the signs of its stop. */
export const colourOf: Record<LandKind, string> = { train: '#c9402f', plane: '#2f6fb8', boat: '#1f7f8c' };

/** A round sign with a wheel, a plane or an anchor. */
export function lineSign(b: Builder, kind: LandKind, [x, y, z]: Vec, size: number): void {
  b.rod(size, 0.14, [x, y, z], 'z', '#ffffff', lit, 22);
  b.rod(size * 0.9, 0.05, [x, y, z + 0.08], 'z', colourOf[kind], coat, 22);
  const s = size * 0.58;
  const white = (w: number, h: number, at: Point, turn = 0) => b.place([x + at[0] * s, y + at[1] * s, z + 0.12], { z: turn }, () => b.box([w * s, h * s, 0.05], [0, (-h * s) / 2, 0], '#ffffff', lit));
  if (kind === 'train') {
    b.rod(s, 0.05, [x, y, z + 0.12], 'z', '#ffffff', lit, 20); b.rod(s * 0.74, 0.06, [x, y, z + 0.13], 'z', colourOf.train, coat, 20);
    for (const turn of [0, 45, 90, 135]) b.place([x, y, z + 0.15], { z: turn }, () => b.box([0.2 * s, 1.6 * s, 0.06], [0, -0.8 * s, 0], '#ffffff', lit));
    b.rod(s * 0.3, 0.1, [x, y, z + 0.16], 'z', '#ffffff', lit, 12);
  } else if (kind === 'plane') {
    white(0.28, 2, [0, 0]); white(1, 0.34, [-0.42, 0.02], 24); white(1, 0.34, [0.42, 0.02], -24); white(0.8, 0.24, [0, -0.8]);
  } else {
    white(0.22, 1.7, [0, -0.08]); white(1, 0.2, [0, 0.42]); b.rod(s * 0.24, 0.06, [x, y + s * 0.95, z + 0.12], 'z', '#ffffff', lit, 12);
    white(0.72, 0.24, [-0.42, -0.72], -32); white(0.72, 0.24, [0.42, -0.72], 32);
  }
}

/** The warehouse of the yard, with the sign of its line, and what stands before it there. From level 2 on, a part of it is cooled. */
export function addStore(b: Builder, kind: LandKind, level: BuildingLevel, nature: Nature): void {
  addBuilding(b, 'warehouse', level, nature);
  lineSign(b, kind, [[-4.9, 3.2, 4.6], [-5.1, 5.2, 4.9], [-5.2, 6.4, 5]][level - 1] as Vec, [0.62, 0.8, 0.95][level - 1]!);
  b.bar([[-4.9, 0, 4.5], [-5.1, 0, 4.8], [-5.2, 0, 4.9]][level - 1] as Vec, [[-4.9, 3, 4.5], [-5.1, 4.8, 4.8], [-5.2, 6, 4.9]][level - 1] as Vec, 0.14, '#39424c', matt);
  const [x, z] = [5.3, 4.7];
  if (kind === 'train') { b.block([1.5, 0.9, 1.1], [x, base, z], '#8a5a3a', matt, 0.03); b.block([1.3, 0.7, 1], [x, base + 0.9, z], '#9a6a45', matt, 0.03); }
  if (kind === 'plane') { b.block([1.9, 0.14, 1.4], [x, base + 0.25, z], '#b9c0c5', tin, 0.02); b.block([1.7, 1.1, 1.2], [x, base + 0.4, z], '#dfe4e8', tin, 0.12); for (const s of [-0.7, 0.7]) b.rod(0.13, 1.3, [x + s, base + 0.14, z], 'z', '#20262c', matt, 10); }
  if (kind === 'boat') { for (const [i, c] of ['#c98a3a', '#3f7f8f', '#c98a3a'].entries()) barrel(b, [x - 0.7 + i * 0.7, base, z], c); }
  if (level > 1) for (const i of level === 2 ? [0] : [0, 1]) { b.block([1.5, 1, 0.8], [6, [0, 2.2, 3][level - 1]! + i * 1.3, -2.5], '#f0f4f6', tin, 0.05); b.rod(0.36, 0.1, [6.78, [0, 2.7, 3.5][level - 1]! + i * 1.3, -2.5], 'x', '#39424c', matt, 14); }
}

function ground(b: Builder, colour = '#a3aaae'): void { b.block([plotSize.width - 0.3, base + 0.2, plotSize.depth - 0.3], [0, -0.2, 0], colour, matt, 0.03); }
/** Posts and wires around a part of the plot. */
function fence(b: Builder, [x0, z0]: Point, [x1, z1]: Point, high = 1.5): void {
  const sides: [Point, Point][] = [[[x0, z0], [x1, z0]], [[x1, z0], [x1, z1]], [[x1, z1], [x0, z1]], [[x0, z1], [x0, z0]]];
  for (const [[ax, az], [bx, bz]] of sides) {
    const long = Math.hypot(bx - ax, bz - az);
    const count = Math.max(1, Math.round(long / 1.9));
    for (let i = 0; i < count; i++) b.box([0.07, high, 0.07], [ax + ((bx - ax) * i) / count, base, az + ((bz - az) * i) / count], '#6d767d', matt);
    for (const y of [0.35, 0.75, 1.15, high]) b.bar([ax, base + y, az], [bx, base + y, bz], 0.03, '#8b949a', tin);
  }
}
/** A pillar of brown rings, on which a wire ends. */
function insulator(b: Builder, [x, y, z]: Vec, high: number): void {
  b.rod(0.07, high, [x, y + high / 2, z], 'y', '#7a4a30', coat, 8);
  for (let i = 0; i < 4; i++) b.rod(0.15, 0.07, [x, y + high * (0.2 + i * 0.2), z], 'y', '#8d5536', coat, 10);
}
function transformer(b: Builder, x: number, z: number, size = 1): void {
  b.block([2.1 * size, 1.7 * size, 1.5 * size], [x, base + 0.25, z], '#7f8f84', coat, 0.06);
  for (const s of [1, -1]) for (let i = 0; i < 5; i++) b.box([0.07, 1.25 * size, 0.42], [x - 0.8 * size + i * 0.4 * size, base + 0.45, z + s * 0.95 * size], '#6c7b71', coat);
  b.rod(0.24 * size, 1.5 * size, [x, base + 2.25 * size, z - 0.45 * size], 'x', '#95a399', coat, 12);
  for (const i of [-1, 0, 1]) insulator(b, [x + i * 0.62 * size, base + 1.95 * size, z + 0.25 * size], 0.85);
}
/** The warning that everybody knows: a yellow triangle with a flash. */
function flash(b: Builder, [x, y, z]: Vec, size: number): void {
  b.place([x, y, z], {}, () => { b.profile([[-size, -size * 0.8], [size, -size * 0.8], [0, size]], 0.05, yellow, lit); });
  b.bar([x + size * 0.14, y + size * 0.5, z + 0.05], [x - size * 0.12, y, z + 0.05], size * 0.12, '#20262c', matt); b.bar([x - size * 0.12, y, z + 0.05], [x + size * 0.16, y, z + 0.05], size * 0.1, '#20262c', matt); b.bar([x + size * 0.16, y, z + 0.05], [x - size * 0.06, y - size * 0.6, z + 0.05], size * 0.12, '#20262c', matt);
}
function powerHouse(b: Builder, x: number, z: number, [w, h, d]: Vec): void {
  b.block([w, h, d], [x, base, z], '#e6dfd0', plain, 0.05); b.block([w + 0.1, 0.45, d + 0.1], [x, base, z], '#7e8a94', matt, 0.03);
  b.block([w + 0.5, 0.25, d + 0.5], [x, base + h, z], '#58636c', matt, 0.05);
  for (const s of [-1, 1]) b.block([0.9, 2, 0.08], [x + s * 0.5, base + 0.1, z + d / 2 + 0.03], '#5d7f6a', coat, 0.02);
  for (let i = 0; i < 4; i++) b.box([w * 0.3, 0.06, 0.06], [x + w * 0.3, base + h - 0.95 + i * 0.16, z + d / 2 + 0.03], '#4a555d', matt);
  flash(b, [x - w * 0.34, base + h - 0.75, z + d / 2 + 0.04], 0.3); wallLamp(b, [x, base + h - 0.3, z + d / 2 + 0.05]);
}
/** A steel frame, from which the wires of the railway come down. */
function portal(b: Builder, x0: number, x1: number, z: number, high: number): void {
  for (const x of [x0, x1]) for (const s of [-0.3, 0.3]) b.bar([x + s, base, z], [x + s * 0.5, high, z], 0.13, '#8b949a', tin);
  b.bar([x0 - 0.4, high, z], [x1 + 0.4, high, z], 0.2, '#8b949a', tin);
  for (const i of [0.2, 0.5, 0.8]) { const x = x0 + (x1 - x0) * i; insulator(b, [x, high - 0.9, z], 0.85); b.bar([x, high - 0.9, z], [x, base + 2.9, z + 2.2], 0.03, '#20262c', matt); }
}

const power: ((b: Builder) => void)[] = [
  (b) => { powerHouse(b, -2.6, -2.4, [4.2, 3, 3.6]); transformer(b, 3, -2.2); fence(b, [1.2, -4.6], [5.9, 0.6]); flash(b, [3.5, 1.2, 0.66], 0.28); },
  (b) => {
    powerHouse(b, -3.1, -2.6, [5, 3.4, 4.2]); transformer(b, 2.3, -2.4, 1.05); transformer(b, 5, -2.4, 0.95); portal(b, 1, 5.9, -4.9, 6.2); fence(b, [0.4, -5.3], [6.2, 1.2]); flash(b, [3.3, 1.2, 1.26], 0.3);
    b.block([1, 1.9, 0.7], [-5.2, base, 2.2], '#cfd6da', tin, 0.04); b.block([1, 1.9, 0.7], [-4.1, base, 2.2], '#cfd6da', tin, 0.04);
  },
  (b) => {
    powerHouse(b, -3.5, -3, [5, 4, 4.4]); for (const x of [1, 3.3, 5.5]) transformer(b, x, -2.8, 0.95); portal(b, 0.2, 6, -5.2, 7.4); fence(b, [-0.3, -5.5], [6.3, 0.4]); flash(b, [3, 1.2, 0.46], 0.3);
    // Batteries, each as large as a container
    for (const [i, z] of [1.9, 4.2].entries()) { b.block([5.8, 2.3, 1.8], [-2.9 + i * 0.3, base + 0.15, z], '#f2f5f6', tin, 0.05); b.box([5.82, 0.28, 1.82], [-2.9 + i * 0.3, base + 1.5, z], '#5fa23f', coat); for (let k = 0; k < 5; k++) b.box([0.72, 1.2, 0.05], [-5 + i * 0.3 + k * 1.05, base + 0.25, z + 0.92], '#aab4ba', matt); }
    roofUnit(b, [-3.5, base + 4.25, -3]); lampPost(b, [4.6, base, 4.4], 0);
  },
];

/** A tank that lies on two feet. */
function lying(b: Builder, [x, y, z]: Vec, radius: number, long: number, colour: string, stripe: string): void {
  for (const s of [-1, 1]) b.block([0.35, y - base + radius * 0.5, radius * 1.5], [x + s * long * 0.3, base, z], '#8d9397', matt, 0.03);
  b.rod(radius, long, [x, y + radius, z], 'x', colour, coat, 22); for (const s of [-1, 1]) b.ball([0.45, radius, radius], [x + (s * long) / 2, y + radius, z], colour, coat);
  b.rod(radius + 0.02, 0.5, [x - long * 0.18, y + radius, z], 'x', stripe, coat, 22); b.rod(0.28, 0.3, [x + long * 0.2, y + radius * 2 + 0.05, z], 'y', '#8b949a', tin, 12);
}
/** A tank that stands, with its ladder and a rail around the top. */
function standing(b: Builder, [x, z]: Point, radius: number, high: number, colour: string, stripe: string): void {
  b.rod(radius, high, [x, base + high / 2, z], 'y', colour, coat, 26); b.rod(radius + 0.03, 0.55, [x, base + high * 0.72, z], 'y', stripe, coat, 26);
  b.rod(radius + 0.05, 0.35, [x, base + high + 0.17, z], 'y', colour, coat, 26, radius * 0.35);
  for (const s of [-0.22, 0.22]) b.bar([x + s, base, z + radius + 0.12], [x + s, base + high + 0.9, z + radius + 0.12], 0.05, '#8b949a', tin);
  for (let y = 0.4; y < high; y += 0.42) b.bar([x - 0.22, base + y, z + radius + 0.12], [x + 0.22, base + y, z + radius + 0.12], 0.04, '#8b949a', tin);
  const posts = 14; const ring = (i: number, y: number): Vec => [x + Math.cos((i / posts) * 2 * Math.PI) * radius * 0.96, base + high + y, z + Math.sin((i / posts) * 2 * Math.PI) * radius * 0.96];
  for (let i = 0; i < posts; i++) { b.bar(ring(i, 0), ring(i, 0.9), 0.05, '#8b949a', tin); b.bar(ring(i, 0.9), ring(i + 1, 0.9), 0.05, '#8b949a', tin); }
}
/** A low wall, so that nothing can run out. */
function basin(b: Builder, [x0, z0]: Point, [x1, z1]: Point): void {
  const [w, d, x, z] = [x1 - x0, z1 - z0, (x0 + x1) / 2, (z0 + z1) / 2];
  for (const s of [-1, 1]) { b.block([w, 0.6, 0.22], [x, base, z + (s * d) / 2], '#c6ccd0', matt, 0.03); b.block([0.22, 0.6, d], [x + (s * w) / 2, base, z], '#c6ccd0', matt, 0.03); }
}
function pump(b: Builder, [x, z]: Point, colour: string): void {
  b.block([1.1, 1.5, 0.7], [x, base, z], colour, coat, 0.06); pane(b, [x, base + 1.1, z + 0.36], [0.6, 0.3], 0.8); b.rod(0.42, 0.28, [x + 0.95, base + 0.8, z], 'x', '#20262c', matt, 16); b.bar([x + 0.55, base + 0.8, z], [x + 0.95, base + 0.8, z], 0.1, '#8b949a', tin);
  b.bar([x + 1.05, base + 0.4, z + 0.3], [x + 1.25, base + 0.05, z + 1.4], 0.08, '#20262c', matt);
}
const pipe = (b: Builder, points: readonly Vec[], colour: string, thick = 0.16) => points.slice(1).forEach((to, i) => b.bar(points[i]!, to, thick, colour, coat));

/** A small truck that brings the fuel to the planes. */
function fuelTruck(b: Builder, x: number, z: number): void {
  for (const dx of [-1.7, 1.5]) for (const s of [-0.75, 0.75]) b.rod(0.36, 0.26, [x + dx, base + 0.36, z + s], 'z', '#20262c', matt, 14);
  b.block([4.9, 0.25, 1.6], [x, base + 0.45, z], '#39424c', matt, 0.04); b.block([1.3, 1.5, 1.7], [x + 1.8, base + 0.6, z], yellow, coat, 0.12); pane(b, [x + 1.9, base + 1.55, z + 0.87], [0.8, 0.5], 0.3);
  b.rod(0.72, 3, [x - 0.75, base + 1.42, z], 'x', '#eef1f2', coat, 18); b.rod(0.74, 0.3, [x - 0.75, base + 1.42, z], 'x', colourOf.plane, coat, 18);
}

const fuel: Record<'plane' | 'boat', ((b: Builder) => void)[]> = {
  plane: [
    (b) => { lying(b, [-1.4, 0.7, -2.6], 1.25, 6.4, '#eef1f2', colourOf.plane); basin(b, [-5.4, -4.5], [2.6, -0.7]); pump(b, [3.9, -2], colourOf.plane); pipe(b, [[1.2, 0.9, -2.6], [3.9, 0.9, -2.4]], '#8b949a'); fuelTruck(b, -1.5, 3); },
    (b) => { for (const x of [-3.9, 0.3]) standing(b, [x, -2.7], 1.75, 4.6, '#eef1f2', colourOf.plane); basin(b, [-6, -5], [2.4, -0.4]); pump(b, [4, -2.6], colourOf.plane); pipe(b, [[-3.9, 0.7, -0.9], [3.9, 0.7, -0.9], [3.9, 0.7, -2.3]], '#8b949a'); fuelTruck(b, -1.8, 3); bollard(b, [4.9, base, 1.2]); },
    (b) => {
      for (const [x, h] of [[-4.2, 5.6], [-0.4, 6.4]] as const) standing(b, [x, -2.9], 1.7, h, '#eef1f2', colourOf.plane); standing(b, [3.3, -3.1], 1.45, 4.8, '#dfe4e8', yellow); basin(b, [-6.15, -5.2], [5.2, -0.7]);
      pipe(b, [[-4.2, 0.8, -1.1], [5.6, 0.8, -1.1], [5.6, 2.6, -1.1], [5.6, 2.6, 2.2]], '#8b949a', 0.2); b.block([2.2, 2.4, 2], [5, base, 3.6], '#e6ebee', plain, 0.05); b.block([2.5, 0.2, 2.3], [5, base + 2.4, 3.6], colourOf.plane, coat, 0.04); pane(b, [5, base + 1.5, 4.62], [1.2, 0.7], 0.8);
      fuelTruck(b, -3, 2.4); fuelTruck(b, -2.4, 4.5); lampPost(b, [1.9, base, 4.7], 0);
    },
  ],
  boat: [
    (b) => { lying(b, [-1.6, 0.7, -2.6], 1.15, 6, '#3c5866', yellow); basin(b, [-5.4, -4.4], [2.2, -0.8]); pump(b, [3.9, -2], colourOf.boat); pipe(b, [[1, 0.9, -2.6], [3.9, 0.9, -2.4]], '#8b949a'); for (const [i, x] of [-4.6, -3.8, -4.2].entries()) barrel(b, [x, base + (i === 2 ? 0.9 : 0), 2.6], '#3c5866'); pallet(b, [2.6, base, 3.2], 2, '#b98146'); },
    (b) => { standing(b, [-2.9, -2.4], 2.5, 4.9, '#3c5866', yellow); basin(b, [-6, -5.3], [0.2, 0.5]); lying(b, [3.2, 0.6, -3.6], 0.8, 3.6, '#eef1f2', colourOf.boat); pump(b, [3.4, 0.2], colourOf.boat); pipe(b, [[-2.9, 0.7, 0.2], [3.4, 0.7, 0.2]], '#8b949a', 0.2); for (const x of [-4.8, -4, -3.2]) barrel(b, [x, base, 3.4], '#3c5866'); },
    (b) => {
      standing(b, [-3.6, -2.5], 2.4, 6.2, '#3c5866', yellow); standing(b, [2.1, -2.7], 2.2, 5.4, '#4a6b7a', yellow); basin(b, [-6.15, -5.35], [4.6, 0.3]);
      // A bridge of pipes that leads to the ship
      for (const x of [-3.6, 2.1]) pipe(b, [[x, 0.8, -0.2], [x, 3.6, 1.3], [5.5, 3.6, 1.3]], '#c8ced2', 0.2); for (const z of [1.3, 4.9]) b.bar([5.5, base, z], [5.5, 3.6, z], 0.18, '#8b949a', tin); pipe(b, [[5.5, 3.6, 1.3], [5.5, 3.6, 5.4]], '#c8ced2', 0.24);
      b.block([2.6, 2.3, 2], [-4, base, 3.8], '#e6ebee', plain, 0.05); b.block([2.9, 0.2, 2.3], [-4, base + 2.3, 3.8], colourOf.boat, coat, 0.04); pane(b, [-4, base + 1.4, 4.82], [1.4, 0.7], 0.8); pump(b, [0.6, 3.6], colourOf.boat); lampPost(b, [-1.6, base, 4.8], 0);
    },
  ],
};

/** What keeps the energy: power for the trains, and fuel for planes and boats. */
export function addTank(b: Builder, kind: LandKind, level: BuildingLevel): void {
  ground(b);
  (kind === 'train' ? power : fuel[kind])[level - 1]!(b);
}
