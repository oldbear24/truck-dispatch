import { accent, blend, type Builder, type Look, type Point } from './kit';
import { dark, plastic, shiny, steel } from './looks';
import type { TruckOptions } from './truck';
import { addWheel, axleHeight } from './wheel';

const nose = 3.28;
const tail = -6.1;
const length = nose - tail;
const middle = (nose + tail) / 2;
const axles = [-2.55, -3.7, -4.85];
const wheelRadius = 0.5;
const floor = 1.22;
const roof = 3.88;

export function addTrailer(b: Builder, options: TruckOptions): void {
  addFrame(b);
  addBody(b, options);
  addTail(b);
  addSides(b, options);
  for (const x of axles) {
    b.rod(0.13, 2, [x, axleHeight(wheelRadius), 0], 'z', '#30363d', steel);
    for (const side of [1, -1] as const) {
      addWheel(b, x, 1.17, side, { style: options.wheels, paint: options.paint, radius: wheelRadius, width: 0.4, hub: 'out' });
    }
  }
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

function addBody(b: Builder, { paint }: TruckOptions): void {
  const rail = '#dfe4e8';
  const light = accent(paint);
  b.block([length - 0.06, 0.2, 2.48], [middle, floor, 0], blend(paint, '#0c1118', 0.3), { gloss: 0.5, rust: 1 }, 0.03);
  b.block([length + 0.04, 0.18, 2.56], [middle, roof - 0.13, 0], rail, { gloss: 0.5, rust: 0.5, dirt: 0.7 }, 0.05);
  b.block([0.14, roof - floor - 0.14, 2.5], [nose - 0.07, floor + 0.1, 0], rail, { gloss: 0.5, rust: 0.6 }, 0.03);
  b.block([0.16, roof - floor - 0.14, 2.5], [tail + 0.08, floor + 0.1, 0], rail, { gloss: 0.5, rust: 0.8 }, 0.03);

  const cloth: Look = { gloss: 0.35, dirt: 1 };
  const [low, high] = [floor + 0.18, roof - 0.12];
  curtain(b, low, low + 0.42, light, cloth);
  curtain(b, low + 0.42, high, paint, cloth);
  // The sign of the game, as on the map
  const at = 0.55;
  const centre = (low + 0.42 + high) / 2;
  b.box([1.22, 1.22, 2.53], [at, centre - 0.61, 0], '#ffffff', { gloss: 0.4 }, { z: 45 });
  b.box([0.8, 0.8, 2.545], [at, centre - 0.4, 0], '#ffb81c', { gloss: 0.4 }, { z: 45 });
  const slope = (x: number, w: number): Point[] => [[x, low + 0.42], [x + w, low + 0.42], [x + w - 1.05, high], [x - 1.05, high]];
  b.profile(slope(-1.35, 0.62), 2.525, light, cloth);
  b.profile(slope(-2.25, 0.3), 2.525, light, cloth);

  for (let x = tail + 0.55; x < nose - 0.3; x += 0.72) b.box([0.07, 0.34, 2.53], [x, floor + 0.12, 0], '#39424c', plastic);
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
    b.block([0.08, 2.28, 1.13], [x, floor + 0.2, side * 0.585], door, { gloss: 0.5, rust: 0.7 }, 0.03);
    for (const z of [0.22, 0.86]) {
      b.rod(0.024, 2.2, [x - 0.065, floor + 1.34, side * z], 'y', '#8d979f', steel, 6);
      b.box([0.05, 0.05, 0.26], [x - 0.08, floor + 0.62, side * (z + 0.08)], '#5f6a73', steel);
    }
    for (const y of [1.62, 2.4, 3.2]) b.box([0.04, 0.09, 0.2], [x - 0.05, y, side * 1.12], '#8d979f', steel);
    b.box([0.03, 0.13, 0.86], [x - 0.05, floor + 0.3, side * 0.6], '#ffcf3a', { gloss: 0.5, dirt: 0.6 });
    b.box([0.03, 0.13, 0.2], [x - 0.054, floor + 0.3, side * 0.6], '#d4342a', { gloss: 0.5, dirt: 0.6 });

    b.block([0.16, 0.24, 0.62], [tail + 0.02, 0.72, side * 0.86], '#20262c', plastic, 0.03);
    b.rod(0.09, 0.05, [tail - 0.075, 0.84, side * 1.03], 'x', '#d22b22', { gloss: 0.9, glow: '#ff2a1a' }, 12);
    b.rod(0.09, 0.05, [tail - 0.075, 0.84, side * 0.82], 'x', '#d22b22', { gloss: 0.9, glow: '#ff2a1a', glowPower: 0.6 }, 12);
    b.rod(0.07, 0.05, [tail - 0.075, 0.84, side * 0.64], 'x', '#f39a26', { gloss: 0.9 }, 12);
    b.lamp([tail - 0.2, 0.84, side * 0.95], 1, '#ff2a1a');
    b.box([0.03, 0.07, 0.16], [x - 0.05, roof - 0.32, side * 1.02], '#d22b22', { gloss: 0.9, glow: '#ff2a1a', glowPower: 0.6 });
  }
  b.box([0.14, 0.14, 2.3], [tail + 0.12, 0.5, 0], '#c7ced4', steel);
  b.box([0.02, 0.13, 0.5], [tail - 0.07, 0.78, 0], '#eef2f5', { gloss: 0.3 });
  b.lightOnGround([tail - 1.1, 0], [3, 3.4], '#ff3a22', 0.4);
  for (const at of [2.6, -0.4, -5.6]) b.box([0.12, 0.06, 2.53], [at, floor + 0.03, 0], '#f39a26', { gloss: 0.9, glow: '#ff9a2a', glowPower: 0.7 });
}

function addSides(b: Builder, { sides, paint, extraLights }: TruckOptions): void {
  if (sides === 'skirts') {
    b.profile([[-1.85, 0.42], [-1.85, floor], [0.5, floor], [0.5, 0.62], [0.3, 0.42]], 2.42, paint, { gloss: 0.6, rust: 0.4 }, 0.05);
    b.box([2.1, 0.07, 2.43], [-0.72, 0.86, 0], accent(paint), { gloss: 0.6 });
    b.profile([[-5.95, 0.6], [-5.95, floor], [-5.5, floor], [-5.5, 0.6]], 2.42, paint, { gloss: 0.6, rust: 0.4 }, 0.05);
  } else {
    for (const y of [0.55, 0.85]) b.box([1.7, 0.1, 2.38], [-0.95, y, 0], '#c7ced4', { gloss: 0.5, metal: 0.4, rust: 0.5 });
    for (const x of [-1.6, -0.3]) b.box([0.08, 0.6, 2.32], [x, 0.55, 0], '#8d979f', steel);
    if (sides === 'tank') b.block([1.1, 0.5, 2.1], [-0.95, 0.42, 0], '#cdd5db', shiny, 0.1);
  }
  if (extraLights) {
    for (const at of [1.4, 0.4, -1.5, -2.6, -3.7, -4.8]) {
      b.box([0.12, 0.06, 2.53], [at, floor + 0.03, 0], '#f39a26', { gloss: 0.9, glow: '#ff9a2a', glowPower: 0.9 });
    }
    for (const side of [1, -1]) b.lightOnGround([-1.6, side * 1.9], [8.5, 2.4], '#ffa040', 0.35);
  }
}
