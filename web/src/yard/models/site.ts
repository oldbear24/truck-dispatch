import type { Group } from 'three';
import type { Nature } from '../outside';
import { plotSize } from '../plan';
import { type BuildingKind, craneHeight, heightOf, type PlotView, scaffoldOf } from '../plots';
import { addBuilding } from './buildings';
import { Builder } from './kit';
import { dark, plastic, steel, window } from './looks';
import { barrel, matt } from './props';

// A free plot, and a building site. What moves on a site is a model of its own, see scene/sites.ts.

const white = '#f4f6f7';
const red = '#d8402f';
const yellow = '#ffc22e';
const pole = '#9aa5ae';
const { width, depth } = plotSize;

/** A clean field with corner posts, a rope and a sign with a plus. */
export function addFreePlot(b: Builder, nature: Nature): void {
  const [w, d] = [width / 2 - 0.5, depth / 2 - 0.5];
  b.block([w * 2 + 0.6, 0.25, d * 2 + 0.6], [0, -0.2, 0], nature.grass, matt, 0.04);
  for (const x of [w, -w]) {
    for (const z of [d, -d]) {
      b.box([0.16, 1, 0.16], [x, 0, z], '#a8763f', matt);
      b.box([0.18, 0.24, 0.18], [x, 0.8, z], yellow, matt);
    }
    b.box([0.05, 0.05, d * 2], [x, 0.72, 0], white, matt);
  }
  b.box([w * 2, 0.05, 0.05], [0, 0.72, -d], white, matt);
  for (const x of [-0.9, 0.9]) b.box([0.14, 1.9, 0.14], [x, 0, 0], '#a8763f', matt);
  b.block([2.7, 1.9, 0.14], [0, 1.15, 0.1], '#1660bf', { gloss: 0.4 }, 0.04);
  b.box([2.46, 1.66, 0.04], [0, 1.27, 0.18], white, matt);
  b.box([2.34, 1.54, 0.04], [0, 1.33, 0.19], '#1660bf', { gloss: 0.4 });
  for (const size of [[0.96, 0.24], [0.24, 0.96]] as const) b.box([...size, 0.05], [0, 2.1 - size[1] / 2, size[0] > 0.5 ? 0.21 : 0.212], white, { glow: '#ffffff', glowPower: 0.3 });
}

type Site = PlotView & { kind: BuildingKind; site: NonNullable<PlotView['site']> };

/** Where the crane stands: between two plots, so that it is never in the way of a building. */
export const craneAt = { x: width / 2 + 1, z: -2 };
/** Where the digger stands beside the pit. */
export const diggerAt = { x: 4.7, z: 0.4 };

/** Something new grows out of a pit. A building that gets a higher level works on behind its scaffold until the new one is nearly there. */
export function addSite(b: Builder, plot: Site, nature: Nature): void {
  const { kind, level, site } = plot;
  const high = heightOf(kind, site.level);
  if (level && site.step < 3) addBuilding(b, kind, level, nature);
  else b.block([width - 0.3, 0.25, depth - 0.3], [0, -0.2, 0], '#c09a66', matt, 0.04);
  if (site.step === 1 && !level) pit(b);
  if (site.step === 2 && !level) walls(b, kind, site.level, high, nature);
  if (site.step === 2 && level) frame(b, high);
  if (site.step === 3) b.raw(Infinity, 0.5, () => addBuilding(b, kind, site.level, nature));
  const scaffold = scaffoldOf(plot);
  if (scaffold) addScaffold(b, scaffold);
  tower(b, craneHeight(kind, site.level));
  supplies(b, site.step, level > 0);
  // Around a building that works, only one half is closed.
  const from = level ? -1.1 : -5.4;
  for (let x = from; x <= 5.5; x += 2.16) barrier(b, x, depth / 2 - 0.35);
  for (const x of level ? [-1.1, 5.4] : [-5.4, 0, 5.4]) {
    b.rod(0.1, 0.2, [x, 1.25, depth / 2 - 0.35], 'y', '#ff9f1c', { gloss: 0.8, glow: '#ff8a14' }, 8);
    b.lamp([x, 1.35, depth / 2 - 0.2], 1.6, '#ff9a2a');
    b.lightOnGround([x, depth / 2 - 0.3], [3.6, 2.8], '#ff9a2a', 0.45, 0.08);
  }
  // Work goes on at night, too.
  b.box([0.1, 4.4, 0.1], [-6, 0, 4.2], pole, steel);
  b.block([0.9, 0.34, 0.2], [-6, 4.3, 4.1], '#fff6df', { gloss: 0.6, glow: '#fff2d0' }, 0.04);
  b.lamp([-6, 4.5, 3.9], 3.4, '#fff0cf');
  b.lightOnGround([-1.5, 0.5], [13, 11], '#ffe9bd', 0.6, 0.12);
}

/** Banks of earth around a dark floor, with the first strips of concrete. From above, that looks deep. */
function pit(b: Builder): void {
  const [x1, x2, z1, z2] = [-5.3, 2.7, -4.6, 2.6];
  const [mx, mz, w, d] = [(x1 + x2) / 2, (z1 + z2) / 2, x2 - x1, z2 - z1];
  b.box([w + 1, 0.03, d + 1], [mx, 0.05, mz], '#5d432c', { ...matt, isDry: true });
  // Steep inside, flat outside
  const bank = (long: number, high: number, colour: string) => b.profile([[-0.15, 0], [1.05, 0], [0.55, high], [0.1, high]], long, colour, matt);
  for (const [at, turn, long, high] of [[[x2, 0.05, mz], 0, d + 1.2, 0.75], [[x1, 0.05, mz], 180, d + 1.2, 1.05], [[mx, 0.05, z1], 90, w + 1.2, 1.15], [[mx, 0.05, z2], -90, w + 1.2, 0.6]] as const) {
    b.place([...at], { y: turn }, () => bank(long, high, turn % 180 ? '#97714a' : '#8b6641'));
  }
  // Strips for the walls, one of them still with its boards and iron
  for (const z of [-3.6, 1.5]) b.box([6.6, 0.42, 0.6], [mx, 0.07, z], '#b8bfc3', matt);
  for (const x of [-4.6, -1.3]) b.box([0.6, 0.42, 5.4], [x, 0.07, -1.05], '#b8bfc3', matt);
  for (const x of [1.45, 2.15]) b.box([0.08, 0.6, 5.4], [x, 0.07, -1.05], '#c99a5b', matt);
  for (let z = -3.4; z < 1.5; z += 0.7) b.box([0.06, 0.9, 0.06], [1.8, 0.07, z], '#8c4a32', steel);
  b.box([1.9, 0.04, 1.2], [-2.9, 0.07, -0.6], '#6f8797', { gloss: 0.95, isDry: true }); // the last rain
  b.ball([3, 2.3, 2.6], [-4.4, 0.35, 4.1], '#9c7549', matt, 20);
  b.ball([2.1, 1.6, 2], [-2.6, 0.2, 4.4], '#a8825a', matt, 70);
  // Tracks of the digger
  for (const z of [-0.75, 0.75]) b.block([2.7, 0.62, 0.5], [diggerAt.x, 0.05, diggerAt.z + z], '#2b3036', matt, 0.16);
}

/** The walls of a building seen from above. The others have only posts and roofs. */
const floors: Partial<Record<BuildingKind, readonly (readonly [x1: number, x2: number, z1: number, z2: number])[]>> = {
  workshop: [[-4.7, 1.5, -4.6, 1.4], [-6, 3, -5.2, 2], [-6, 6, -5.5, 2.1]],
  warehouse: [[-5, 2.2, -4.8, 0.8], [-5.8, 5.8, -5.5, 1.5], [-6.1, 6.1, -5.4, 2]],
  office: [[-5.1, 1.5, -3.5, -0.5], [-5.6, 3.8, -5, 0.6], [-3.6, 5.4, -5.1, 1.1]],
  museum: [[-5.6, 2.9, -4.9, 2.9], [-6.1, 6.1, -4.9, 2.8], [-6.1, 6.1, -4.9, 2.7]],
};

/** The first storey stands, and on its ceiling the iron for the next one. */
function walls(b: Builder, kind: BuildingKind, level: 1 | 2 | 3, high: number, nature: Nature): void {
  const top = Math.max(2.3, Math.min(high * 0.42, 5));
  b.raw(top, 0.72, () => addBuilding(b, kind, level, nature));
  const floor = floors[kind]?.[level - 1];
  if (!floor) return frame(b, Math.max(4.4, high * 0.8), 1.6);
  const [x1, x2, z1, z2] = floor;
  const [w, d, up] = [x2 - x1, z2 - z1, Math.min(1.9, high - top)];
  b.block([w + 0.2, 0.22, d + 0.2], [(x1 + x2) / 2, top - 0.06, (z1 + z2) / 2], '#b8bfc3', matt, 0.03);
  const posts = Array.from({ length: 4 }, (_, i) => x1 + 0.3 + ((w - 0.6) * i) / 3);
  for (const x of posts) for (const z of [z1 + 0.3, z2 - 0.3]) b.box([0.22, up, 0.22], [x, top + 0.1, z], '#c5583c', steel);
  for (const z of [z1 + 0.3, z2 - 0.3]) b.box([posts[2]! - posts[0]! + 0.22, 0.22, 0.22], [(posts[0]! + posts[2]!) / 2, top + up, z], '#d9573a', steel);
  const brick = (w - 0.6) / 3;
  for (let i = 0; i < 4; i++) b.block([brick * (i === 3 ? 0.6 : 0.95), 0.34, 0.3], [posts[3]! - brick / 2, top + 0.16 + i * 0.36, z1 + 0.3], i % 2 ? '#c4714f' : '#b5633f', matt, 0.02);
}

/** Columns and beams that show how high the new building will be. */
function frame(b: Builder, high: number, front = 1.3): void {
  const [beam, top] = ['#d9573a', high - 0.4];
  for (const x of [-6, -2, 2, 6]) {
    for (const z of [-5.3, front]) b.box([0.26, x > 5 && z > 0 ? top * 0.6 : top, 0.26], [x, 0.1, z], beam, steel);
    if (x < 5) b.box([0.26, 0.3, front + 5.3], [x, top, (front - 5.3) / 2], beam, steel);
  }
  for (const y of top > 7 ? [top / 2, top] : [top]) {
    b.box([12.2, 0.28, 0.26], [0, y, -5.3], beam, steel);
    b.box([8.2, 0.28, 0.26], [-2, y, front], beam, steel);
  }
}

function addScaffold(b: Builder, { z, decks }: { z: number; decks: number[] }): void {
  const [near, far, top] = [z + 0.95, z, decks.at(-1)! + 1.1];
  const xs = [-5.6, -3.6, -1.6, 0.4];
  for (const x of xs) for (const at of [far, near]) b.rod(0.055, top, [x, top / 2, at], 'y', pole, steel, 5);
  decks.forEach((y, i) => {
    b.box([6.2, 0.1, 0.92], [-2.6, y - 0.1, (near + far) / 2], '#c99a5b', matt);
    b.box([6, 0.07, 0.07], [-2.6, y + 0.9, near], pole, steel);
    const [from, to] = i % 2 ? [xs[1]!, xs[0]!] : [xs[0]!, xs[1]!];
    b.bar([from, y - 1.9, near + 0.05], [to, y - 0.05, near + 0.05], 0.07, pole, steel);
  });
  // A net keeps the dust away from the yard.
  b.box([1.9, top - 2.1, 0.04], [-0.6, 2, near + 0.06], '#4f8f7a', matt);
}

/** What lies around, at the right side: iron and pipes for the pit, then bricks and boards, and in the end paint. */
function supplies(b: Builder, step: 1 | 2 | 3, isUpgrade: boolean): void {
  const z = depth / 2 - 1.4;
  if (step === 1) {
    for (const [i, y] of [[0, 0.3], [1, 0.3], [2, 0.3], [0.5, 0.72], [1.5, 0.72]] as const) b.rod(0.24, 2.4, [2.6, y, z - 0.6 + i * 0.5], 'x', '#a9b4bc', { gloss: 0.4 }, 8);
  } else {
    b.block([1.3, 0.8, 0.8], [4.6, 0.05, z], '#c4714f', matt, 0.02);
    b.block([1.3, 0.4, 0.8], [3.1, 0.05, z + 0.1], '#c4714f', matt, 0.02);
  }
  if (step === 2) {
    for (let i = 0; i < 3; i++) b.box([2.4, 0.14, 0.3], [1.3, 0.05 + i * 0.16, z + 0.2], '#d2a463', matt, { y: 6 });
    b.rod(0.42, 0.85, [5.7, 1, z - 1.6], 'y', yellow, { gloss: 0.5 }, 10, 0.24); // for the concrete
    b.box([0.7, 0.6, 0.5], [5.7, 0.05, z - 1.6], dark, plastic);
  }
  if (step === 3) for (const [x, colour] of [[1.6, '#3d78b8'], [2.3, white], [1.9, '#ffb81c']] as const) barrel(b, [x, 0.05, z + (x === 1.9 ? 0.6 : 0)], colour);
  // The small house of the workers
  if (!isUpgrade && step === 1) b.block([1.7, 2.1, 2.5], [5.4, 0.1, -4], '#e9edf0', { gloss: 0.3 }, 0.05);
}

function barrier(b: Builder, x: number, z: number): void {
  for (const side of [-0.8, 0.8]) b.box([0.12, 1.1, 0.4], [x + side, 0, z], '#5b646d', matt);
  for (const y of [0.4, 0.8]) for (let i = 0; i < 4; i++) b.box([0.48, 0.24, 0.08], [x + (i - 1.5) * 0.48, y, z + 0.06], i % 2 ? white : red, matt);
}

/** The part of the crane that stands. */
function tower(b: Builder, high: number): void {
  const { x, z } = craneAt;
  b.block([1.7, 0.6, 1.7], [x, 0, z], '#a9b0b4', matt, 0.05);
  for (const dx of [-0.38, 0.38]) for (const dz of [-0.38, 0.38]) b.box([0.12, high - 1.4, 0.12], [x + dx, 0.6, z + dz], yellow, steel);
  const count = Math.floor((high - 2) / 1.28);
  for (let i = 0; i < count; i++) {
    const [y, s] = [0.7 + i * 1.28, i % 2 ? 1 : -1];
    b.bar([x - 0.38 * s, y, z + 0.4], [x + 0.38 * s, y + 1.25, z + 0.4], 0.07, yellow, steel);
    b.bar([x - 0.4, y, z - 0.38 * s], [x - 0.4, y + 1.25, z + 0.38 * s], 0.07, yellow, steel);
  }
  b.lamp([x, high + 0.9, z], 1.8, '#ff3a22');
}

/** The part of the crane that turns, with its cabin. The arm goes to the left, and the origin is on top of the tower. */
export function createArm(): Group {
  const b = new Builder();
  b.block([1.05, 1.1, 1], [-0.1, -1.05, 0.75], white, { gloss: 0.4 }, 0.08);
  b.box([0.06, 0.55, 0.8], [-0.64, -0.7, 0.75], window, { gloss: 1, glow: '#ffb45a', glowPower: 0.5 });
  for (const z of [0.3, -0.3]) b.box([10.2, 0.13, 0.13], [-4.5, 0, z], yellow, steel);
  b.box([9.6, 0.11, 0.11], [-4.3, 0.66, 0], yellow, steel);
  for (let i = 0; i < 9; i++) b.bar([-9.1 + i, 0.08, i % 2 ? 0.3 : -0.3], [-8.5 + i, 0.68, 0], 0.07, yellow, steel);
  // Short, because the next building begins right behind it
  b.box([1.5, 0.15, 0.75], [0.95, 0, 0], yellow, steel);
  b.block([0.7, 1.2, 1.1], [1.3, -1.05, 0], '#8d979f', matt, 0.05);
  b.box([0.16, 0.2, 0.16], [0, 0.72, 0], '#ff3a22', { gloss: 0.6, glow: '#ff3a22' });
  return b.build();
}

/** What hangs on the crane: pipes, a bucket of concrete, or a piece of the roof. */
export function createLoad(step: 1 | 2 | 3): Group {
  const b = new Builder();
  b.block([0.36, 0.4, 0.3], [0, -0.4, 0], red, { gloss: 0.4 }, 0.05);
  if (step === 1) {
    for (const z of [-0.35, 0, 0.35]) b.rod(0.17, 3, [0, -1.2, z], 'x', '#a9b4bc', { gloss: 0.4 }, 7);
  } else if (step === 2) b.rod(0.3, 1.1, [0, -1.35, 0], 'y', '#ff9c2a', { gloss: 0.4 }, 10, 0.62);
  else b.block([3.2, 0.2, 1.7], [0, -1.35, 0], '#8fa3b1', { gloss: 0.4 }, 0.04);
  if (step !== 2) for (const x of [-1, 1]) b.bar([0, -0.3, 0], [x, -1.15, 0], 0.04, dark, steel);
  return b.build();
}

/** One metre of cable below the origin. */
export const createCable = (): Group => new Builder().box([0.07, 1, 0.07], [0, -1, 0], dark, steel).build();

/** The part of the digger that turns, with its arm to the left. */
export function createDigger(): Group {
  const b = new Builder();
  b.block([2.1, 0.8, 1.6], [0.35, 0.75, 0], yellow, { gloss: 0.5 }, 0.1);
  b.block([1, 1.1, 0.8], [-0.35, 1.5, 0.38], '#e9edf0', { gloss: 0.4 }, 0.06);
  b.box([0.06, 0.7, 0.6], [-0.86, 1.75, 0.38], window, { gloss: 1 });
  b.box([0.6, 0.7, 0.06], [-0.35, 1.75, 0.79], window, { gloss: 1 });
  b.bar([-0.5, 1.3, -0.35], [-2.3, 3, -0.35], 0.32, yellow, { gloss: 0.5 });
  b.bar([-2.3, 3, -0.35], [-3.9, 1.35, -0.35], 0.26, yellow, { gloss: 0.5 });
  b.bar([-1, 1.4, -0.35], [-1.9, 2.4, -0.35], 0.12, pole, steel);
  b.block([0.8, 0.7, 0.9], [-3.95, 0.7, -0.35], '#59626b', steel, 0.12);
  return b.build();
}

/** Somebody who works here. He looks along X. When he is glad, both arms are up. */
export function createWorker(helmet: string, isGlad = false): Group {
  const b = new Builder();
  for (const z of [0.11, -0.11]) b.box([0.2, 0.82, 0.18], [0, 0, z], '#2f4a6b', matt);
  b.block([0.32, 0.68, 0.5], [0, 0.8, 0], '#ff7a1f', matt, 0.06);
  b.box([0.34, 0.09, 0.52], [0, 1.02, 0], '#f3f0b0', { gloss: 0.6 });
  for (const side of [1, -1]) {
    if (isGlad) b.bar([0, 1.4, side * 0.28], [0.05, 2, side * 0.55], 0.15, '#ff7a1f', matt);
    else b.box([0.15, 0.62, 0.15], [0.05, 0.84, side * 0.33], '#ff7a1f', matt, { z: 12 });
  }
  b.box([0.24, 0.26, 0.24], [0.01, 1.5, 0], '#e3b08c', matt);
  b.rod(0.2, 0.17, [0, 1.79, 0], 'y', helmet, { gloss: 0.6 }, 8, 0.11);
  b.rod(0.24, 0.04, [0.04, 1.71, 0], 'y', helmet, { gloss: 0.6 }, 8);
  return b.build();
}

/** An amber frame around the plot that is open. */
export function createMark(): Group {
  const b = new Builder(0, true);
  const [w, d] = [width + 0.7, depth + 0.7];
  const look = { gloss: 0.3, glow: '#ffb81c', glowPower: 0.7 };
  for (const z of [d / 2, -d / 2]) b.box([w + 0.34, 0.16, 0.34], [0, 0, z], '#ffb81c', look);
  for (const x of [w / 2, -w / 2]) b.box([0.34, 0.16, d - 0.34], [x, 0, 0], '#ffb81c', look);
  return b.build();
}
