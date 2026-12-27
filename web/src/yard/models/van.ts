import type { Group } from 'three';
import type { VehicleLook } from '../vehicle';
import { arc, blend, Builder, type Look, type Point } from './kit';
import { dark, glass, plastic, shiny, steel, window } from './looks';
import { addWheel } from './wheel';

const wheelRadius = 0.37;
/** Middle of the front axle, which steers, and of the driven one. */
export const vanSteer = 1.38;
export const vanDrive = -1.3;

/** A small van from long ago. The origin is in its middle, on the ground, and it looks along X. */
export function createVan(look: VehicleLook): Group {
  const { paint, trim, rims } = look;
  const b = new Builder(look.wear);
  const coat: Look = { gloss: 0.7, rust: 0.8 };
  // Round and a bit narrower at the top, like a loaf of bread
  b.shaped((p) => { p.z *= 1 - 0.13 * Math.max(0, p.y - 1) - 0.05 * Math.max(0, Math.abs(p.x) - 1.5); }, () => {
    b.profile([[-2.16, 0.36], [2.08, 0.36], [2.24, 0.55], [2.22, 0.98], [2.02, 1.2], [-2.18, 1.2], [-2.22, 0.6]], 1.82, paint, coat, 0.11);
    b.profile([[-2.16, 1.14], [2, 1.14], [1.5, 1.8], [1.18, 2], [-1.86, 2.02], [-2.1, 1.84]], 1.78, trim, { gloss: 0.6, rust: 0.35 }, 0.14);
    for (const at of [vanSteer, vanDrive]) b.profile(arc([at, 0.37], 0.47, 0, 180, 8), 1.86, '#1c2126', plastic);
    b.box([4.3, 0.07, 1.86], [0, 1.13, 0], '#d9dfe3', shiny); // a line of chrome
    b.profile([[0.62, 1.26], [1.76, 1.26], [1.4, 1.75], [0.62, 1.75]], 1.8, window, glass);
    b.profile([[-0.3, 1.3], [0.36, 1.3], [0.36, 1.72], [-0.3, 1.72]], 1.8, window, glass);
    b.box([0.55, 0.42, 0.04], [-2.13, 1.32, 0], window, glass, { y: 90 });
    addFace(b, look);
    addMendedDoor(b, paint);
  });
  addRoof(b);
  for (const side of [1, -1] as const) {
    for (const at of [vanSteer, vanDrive]) addWheel(b, at, 0.92, side, { radius: wheelRadius, width: 0.26, colour: rims, hub: 'out' });
    b.bar([1.55, 1.36, side * 0.9], [1.62, 1.4, side * 1.06], 0.04, dark, plastic);
    b.rod(0.12, 0.05, [1.6, 1.44, side * 1.12], 'x', '#dfe5ea', shiny, 10);
  }
  return b.build();
}

/** Two big eyes and a small smile. */
function addFace(b: Builder, { trim }: VehicleLook): void {
  // The windscreen lies on the slope between the two halves of the body.
  const slope: [Point, Point] = [[1.94, 1.24], [1.55, 1.75]];
  const [[x1, y1], [x2, y2]] = slope;
  b.profile([[x1 - 0.05, y1], [x1 + 0.03, y1], [x2 + 0.03, y2], [x2 - 0.05, y2]], 1.42, window, glass);
  b.box([0.5, 0.5, 0.05], [1.78, 1.24, 0], trim, plastic, { z: 38 }); // the bar in its middle
  for (const side of [1, -1]) {
    b.rod(0.24, 0.12, [2.2, 0.84, side * 0.6], 'x', '#e4e9ec', { ...shiny, dirt: 0.2 }, 14);
    b.rod(0.19, 0.06, [2.27, 0.84, side * 0.6], 'x', '#fffbe9', { gloss: 1, dirt: 0, glow: '#ffeec4' }, 14);
    b.rod(0.06, 0.05, [2.22, 1.1, side * 0.66], 'x', '#f39a26', { gloss: 0.9, glow: '#ff8a14', glowPower: 0.45 }, 8);
    b.bar([2.26, 0.6, 0], [2.25, 0.72, side * 0.27], 0.05, '#20262c', plastic);
    b.lamp([2.42, 0.86, side * 0.6], 1, '#ffe9bf');
    b.box([0.05, 0.24, 0.13], [-2.22, 0.72, side * 0.72], '#c5281f', { gloss: 0.9, glow: '#ff2a1a' });
    b.lamp([-2.34, 0.84, side * 0.72], 0.8, '#ff2a1a');
  }
  // Somebody has parked by ear. The front bumper hangs a little.
  b.block([0.14, 0.13, 1.84], [2.24, 0.34, 0], '#cfd7dc', { ...steel, rust: 0.9 }, 0.04, { x: 4 });
  b.block([0.14, 0.13, 1.78], [-2.24, 0.38, 0], '#cfd7dc', { ...steel, rust: 0.9 }, 0.04);
  b.box([0.02, 0.12, 0.42], [2.325, 0.35, 0], '#eef2f5', { gloss: 0.3 }, { x: 4 });
  b.lightOnGround([4.9, 0], [5, 3.8], '#ffe2ae', 0.6);
}

/** One door comes from another van. The other side only has a seam. */
function addMendedDoor(b: Builder, paint: string): void {
  const seam = blend(paint, '#0c1118', 0.5);
  b.box([0.94, 0.62, 0.05], [1.12, 0.5, 0.9], '#d98a3a', { gloss: 0.5, rust: 0.7 });
  for (const x of [0.6, 1.64]) b.box([0.03, 0.7, 1.83], [x, 0.44, 0], seam);
  for (const x of [-0.95, -1.9]) b.box([0.03, 0.7, 1.83], [x, 0.44, 0], seam);
  b.box([0.16, 0.05, 1.88], [0.8, 0.98, 0], '#dfe5ea', shiny);
}

/** A rack with everything that did not fit inside. */
function addRoof(b: Builder): void {
  const [wood, y] = ['#a3703f', 2.02];
  for (const z of [0.56, -0.56]) b.box([2.3, 0.05, 0.06], [-0.55, y + 0.1, z], '#59626b', steel);
  for (let i = 0; i < 6; i++) b.box([0.12, 0.05, 1.3], [-1.6 + i * 0.42, y + 0.13, 0], wood, { gloss: 0.1 });
  b.rod(wheelRadius, 0.2, [-1.15, y + 0.28, -0.12], 'y', '#23272c', { gloss: 0.12 }, 14);
  b.rod(0.2, 0.21, [-1.15, y + 0.285, -0.12], 'y', '#b8bfc4', { gloss: 0.4, rust: 1 }, 12);
  b.block([0.5, 0.24, 0.72], [-0.2, y + 0.18, 0.1], '#8a4b34', { gloss: 0.35 }, 0.04); // a suitcase
  for (const z of [-0.12, 0.32]) b.box([0.52, 0.25, 0.06], [-0.2, y + 0.18, z], '#d9b98a', { gloss: 0.3 });
  b.rod(0.02, 0.5, [1.2, y + 0.2, -0.6], 'y', '#3a4149', steel, 5);
}
