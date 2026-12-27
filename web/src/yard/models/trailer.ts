import type { Group } from 'three';
import type { VehicleLook } from '../vehicle';
import { blend, Builder, type Look, type Point } from './kit';
import { dark, plastic, steel } from './looks';
import { addWheel, axleHeight } from './wheel';

const nose = 3.28;
const tail = -6.1;
const length = nose - tail;
const middle = (nose + tail) / 2;
const axles = [-2.55, -3.7, -4.85];
const wheelRadius = 0.5;
const floor = 1.22;
const roof = 3.88;
/** Middle of the three axles, which the trailer turns around. */
export const bogie = -3.7;

/** The trailer of a truck, with the same origin as its tractor. */
export function createTrailer(look: VehicleLook): Group {
  const b = new Builder(look.wear);
  addFrame(b);
  addBody(b, look);
  addTail(b);
  addSides(b, look);
  for (const x of axles) {
    b.rod(0.13, 2, [x, axleHeight(wheelRadius), 0], 'z', '#30363d', steel);
    for (const side of [1, -1] as const) addWheel(b, x, 1.17, side, { radius: wheelRadius, width: 0.4, colour: look.rims, hub: 'out' });
  }
  return b.build();
}

function addFrame(b: Builder): void {
  for (const z of [0.5, -0.5]) {
    b.box([6.4, 0.22, 0.14], [-2.75, 1, z], '#3a4149', steel);
    b.box([2.8, 0.1, 0.14], [1.85, 1.13, z], '#3a4149', steel);
    b.box([0.14, 0.62, 0.14], [0.28, 0.42, z * 1.7], '#5b646d', steel); // landing legs
    b.box([0.34, 0.06, 0.3], [0.28, 0.36, z * 1.7], '#5b646d', steel);
  }
  b.box([3.4, 0.04, 2.3], [-3.7, 1.06, 0], dark, plastic);
  b.box([0.03, 0.5, 2.1], [-5.5, 0.4, 0], '#1d2126', plastic);
}

function addBody(b: Builder, { paint, trim, wear }: VehicleLook): void {
  const rail = '#dfe4e8';
  b.block([length - 0.06, 0.2, 2.48], [middle, floor, 0], blend(paint, '#0c1118', 0.3), { gloss: 0.5, rust: 1 }, 0.03);
  b.block([length + 0.04, 0.18, 2.56], [middle, roof - 0.13, 0], rail, { gloss: 0.5 }, 0.05);
  b.block([0.14, roof - floor - 0.14, 2.5], [nose - 0.07, floor + 0.1, 0], rail, { gloss: 0.5 }, 0.03);
  b.block([0.16, roof - floor - 0.14, 2.5], [tail + 0.08, floor + 0.1, 0], rail, { gloss: 0.5 }, 0.03);

  const cloth: Look = { gloss: 0.35 };
  const [low, high] = [floor + 0.18, roof - 0.12];
  curtain(b, low, low + 0.42, trim, cloth);
  curtain(b, low + 0.42, high, paint, cloth);
  // The sign of the game, as on the map
  const at = 0.55;
  const centre = (low + 0.42 + high) / 2;
  b.box([1.22, 1.22, 2.53], [at, centre - 0.61, 0], '#ffffff', { gloss: 0.4 }, { z: 45 });
  b.box([0.8, 0.8, 2.545], [at, centre - 0.4, 0], '#ffb81c', { gloss: 0.4 }, { z: 45 });
  const slope = (x: number, w: number): Point[] => [[x, low + 0.42], [x + w, low + 0.42], [x + w - 1.05, high], [x - 1.05, high]];
  b.profile(slope(-1.35, 0.62), 2.525, trim, cloth);
  b.profile(slope(-2.25, 0.3), 2.525, trim, cloth);
  if (wear > 0.4) addPatches(b, blend(paint, '#ffffff', 0.3), blend(paint, '#0c1118', 0.3));

  for (let x = tail + 0.55; x < nose - 0.3; x += 0.72) b.box([0.07, 0.34, 2.53], [x, floor + 0.12, 0], '#39424c', plastic);
}

/** Old curtains have been sewn more than once. */
function addPatches(b: Builder, light: string, dark: string): void {
  for (const [x, y, size, turn, colour] of [[-4.6, 2.6, 0.7, 8, light], [1.95, 2.15, 0.5, -11, dark], [-3.55, 2.1, 0.42, 20, dark]] as const) {
    b.box([size, size * 0.85, 2.53], [x, y, 0], colour, { gloss: 0.2 }, { z: turn });
  }
}

function addSides(b: Builder, { paint, skirts, extraLights }: VehicleLook): void {
  if (skirts) {
    b.profile([[-1.85, 0.42], [-1.85, floor], [0.5, floor], [0.5, 0.62], [0.3, 0.42]], 2.42, paint, { gloss: 0.6, rust: 0.4 }, 0.05);
    b.profile([[-5.95, 0.6], [-5.95, floor], [-5.5, floor], [-5.5, 0.6]], 2.42, paint, { gloss: 0.6, rust: 0.4 }, 0.05);
  } else {
    for (const y of [0.55, 0.85]) b.box([1.7, 0.1, 2.38], [-0.95, y, 0], '#c7ced4', { gloss: 0.5, metal: 0.4, rust: 0.5 });
    for (const x of [-1.6, -0.3]) b.box([0.08, 0.6, 2.32], [x, 0.55, 0], '#8d979f', steel);
  }
  if (!extraLights) return;
  for (const at of [1.4, 0.4, -1.5, -2.6, -3.7, -4.8]) b.box([0.12, 0.06, 2.53], [at, floor + 0.03, 0], '#f39a26', { gloss: 0.9, glow: '#ff9a2a', glowPower: 0.9 });
  for (const side of [1, -1]) b.lightOnGround([-1.6, side * 1.9], [8.5, 2.4], '#ffa040', 0.35);
}

/** A side curtain hanging in shallow folds, for both sides at once. */
function curtain(b: Builder, low: number, high: number, colour: string, look: Look): void {
  const folds = 22;
  const start = tail + 0.14;
  const step = (length - 0.26) / (folds * 2);
  const edge: Point[] = Array.from({ length: folds * 2 + 1 }, (_, i) => [start + i * step, i % 2 ? 1.25 : 1.228]);
  const outline = [...edge, ...edge.map(([x, z]): Point => [x, -z]).reverse()];
  b.place([0, (low + high) / 2, 0], { x: 90 }, () => b.profile(outline, high - low, colour, look));
}

function addTail(b: Builder): void {
  const x = tail - 0.02;
  const door = '#e6eaed';
  for (const side of [1, -1]) {
    b.block([0.08, 2.28, 1.13], [x, floor + 0.2, side * 0.585], door, { gloss: 0.5 }, 0.03);
    for (const z of [0.22, 0.86]) b.rod(0.024, 2.2, [x - 0.065, floor + 1.34, side * z], 'y', '#8d979f', steel, 6);
    b.box([0.03, 0.13, 0.86], [x - 0.05, floor + 0.3, side * 0.6], '#ffcf3a', { gloss: 0.5 });
    b.block([0.16, 0.24, 0.62], [tail + 0.02, 0.72, side * 0.86], '#20262c', plastic, 0.03);
    b.box([0.05, 0.16, 0.4], [tail - 0.075, 0.76, side * 0.92], '#d22b22', { gloss: 0.9, glow: '#ff2a1a' });
    b.lamp([tail - 0.2, 0.84, side * 0.95], 1, '#ff2a1a');
  }
  b.box([0.14, 0.14, 2.3], [tail + 0.12, 0.5, 0], '#c7ced4', steel);
  b.lightOnGround([tail - 1.1, 0], [3, 3.4], '#ff3a22', 0.4);
  for (const at of [2.6, -0.4, -5.6]) b.box([0.12, 0.06, 2.53], [at, floor + 0.03, 0], '#f39a26', { gloss: 0.9, glow: '#ff9a2a', glowPower: 0.7 });
}
