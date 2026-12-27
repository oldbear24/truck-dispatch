import type { Group } from 'three';
import type { VehicleLook } from '../vehicle';
import { arc, blend, Builder, type Look, type Point } from './kit';
import { dark, glass, plastic, shiny, steel, window } from './looks';
import { addWheel, axleHeight } from './wheel';

const front = 6;
const rear = 3.72; // back of the large cab and of the floor under both cabs
const wheelRadius = 0.55;
/** Middle of the front axle, and of the driven one below the plate that carries the trailer. */
export const steer = 4.62;
export const drive = 1.35;

/** The front of a truck. The origin is in the middle of the whole truck, on the ground, and it looks along X. */
export function createTractor(look: VehicleLook): Group {
  const b = new Builder(look.wear);
  addChassis(b);
  if (look.skirts) b.block([1.72, 0.74, 2.44], [2.88, 0.36, 0], look.paint, { gloss: 0.7, rust: 0.5 }, 0.07);
  else addTank(b);
  // Straight parts leaned inwards together, so that nothing on the cab can stick out or sink in.
  b.shaped((p) => {
    p.z *= 1 - 0.03 * (p.x - rear) / 2.3 - 0.045 * Math.max(0, p.y - 1.25);
  }, () => {
    addFloor(b, look);
    addCab(b, look);
    addFace(b, look);
    if (look.spoiler) addSpoiler(b, look);
    if (look.extraLights) addExtraLights(b, look);
  });
  addMirrors(b);
  for (const side of [1, -1] as const) {
    addWheel(b, steer, 1.13, side, { radius: wheelRadius, width: 0.36, colour: look.rims, hub: 'out' });
    addWheel(b, drive, 1.16, side, { radius: wheelRadius, width: 0.64, colour: look.rims, hub: 'deep' });
  }
  return b.build();
}

function addChassis(b: Builder): void {
  for (const z of [0.42, -0.42]) b.box([5.1, 0.24, 0.12], [2.95, 0.72, z], '#3a4149', steel);
  b.box([0.14, 0.2, 1.7], [0.42, 0.72, 0], '#3a4149', steel);
  b.rod(0.17, 2, [drive, axleHeight(wheelRadius), 0], 'z', '#30363d', steel);
  b.block([1.1, 0.1, 0.95], [1.45, 0.98, 0], '#20252a', { gloss: 0.5, rust: 0.6 }, 0.03); // the plate that carries the trailer
  const guard: Point[] = [...arc([drive, 0.55], 0.66, 15, 165, 8), ...arc([drive, 0.55], 0.61, 165, 15, 8)];
  for (const z of [0.84, -0.84]) {
    b.profile(guard, 0.66, dark, plastic, 0, z);
    b.box([0.05, 0.13, 0.42], [0.36, 0.76, z], '#c22c25', { gloss: 0.8, glow: '#ff2a1a', glowPower: 0.7 });
  }
}

/** The fuel tank on one side, with rounded edges and two straps, and the battery and air tank on the other. */
function addTank(b: Builder): void {
  const [long, high] = [0.8, 0.56];
  const section = (w: number, h: number, cut: number): Point[] => [
    [-w, cut - h], [cut - w, -h], [w - cut, -h], [w, cut - h], [w, h - cut], [w - cut, h], [cut - w, h], [-w, h - cut],
  ];
  b.box([1.5, 0.05, 1.5], [2.88, 1.0, 0], '#4a525b', steel);
  b.place([3.2, 0.42 + high / 2, 0.86], { y: 90 }, () => {
    b.profile(section(0.29, high / 2, 0.13), long, '#dce3e9', shiny, 0.03);
    for (const at of [-0.28, 0.28]) b.profile(section(0.302, high / 2 + 0.012, 0.135), 0.07, '#555e67', steel, 0, at * long);
  });
  b.block([0.62, 0.5, 0.5], [3.28, 0.44, -0.86], '#3b434c', plastic, 0.05);
  b.rod(0.15, 0.6, [2.5, 0.66, -0.86], 'x', '#59626b', steel, 12);
}

/** Wheel arch, steps and bumper. */
function addFloor(b: Builder, { paint }: VehicleLook): void {
  const arch = arc([steer, 0.55], 0.7, 0, 156, 9);
  b.profile([[front + 0.05, 0.62], [front + 0.05, 1.27], [rear, 1.27], [rear, 0.84], ...arch.reverse(), [steer + 0.7, 0.62]], 2.46, blend(paint, '#0c1118', 0.12), { gloss: 0.65, rust: 0.8 }, 0.05);
  b.profile([...arc([steer, 0.55], 0.74, 4, 153, 9), ...arc([steer, 0.55], 0.69, 153, 4, 9)], 2.52, dark, plastic);
  b.block([0.78, 0.44, 2.5], [front - 0.3, 0.34, 0], dark, plastic, 0.09);
  for (const y of [0.5, 0.86]) b.box([0.5, 0.05, 2.53], [front - 0.42, y, 0], '#9aa5ae', shiny);
}

const foot: Point = [6.06, 1.95];
/** Upper end of the windscreen. */
const topOf = ({ cab }: VehicleLook): Point => (cab === 'large' ? [5.78, 3] : [5.81, 2.86]);

function addCab(b: Builder, { cab, paint, trim }: VehicleLook): void {
  const coat: Look = { gloss: 0.75, rust: 0.75 };
  const isLarge = cab === 'large';
  const back = isLarge ? rear : 4.2;
  const outline: Point[] = isLarge
    ? [[back, 1.25], [6.03, 1.25], foot, [5.78, 3], [5.42, 3.58], [5.05, 3.72], [back, 3.72]]
    : [[back, 1.25], [6.03, 1.25], foot, [5.81, 2.86], [5.55, 3.04], [back, 3.04]];
  b.profile(outline, 2.46, paint, coat, 0.08);

  const top = isLarge ? 2.86 : 2.74;
  // Windows, seams and stripes are slabs through the whole cab, so one part makes both sides.
  b.profile([[4.86, 2.02], [5.35, 2.02], [5.5, 1.88], [5.88, 1.88], [5.66, top], [4.86, top]], 2.49, dark, plastic);
  b.profile([[4.92, 2.08], [5.38, 2.08], [5.53, 1.94], [5.8, 1.94], [5.6, top - 0.06], [4.92, top - 0.06]], 2.51, window, glass);
  for (const x of [4.76, 5.9]) b.box([0.025, x > 5 ? 0.6 : 1.5, 2.475], [x, 1.29, 0], blend(paint, '#0c1118', 0.55));
  b.box([0.2, 0.06, 2.51], [4.98, 1.74, 0], dark, plastic);
  if (isLarge) return void b.profile([[3.8, 1.4], [4.25, 1.4], [4.68, 3.4], [4.23, 3.4]], 2.476, trim, { gloss: 0.7 });

  // The small cab has a light roof, and a stripe around it that somebody painted by hand.
  b.block([1.42, 0.12, 2.3], [4.94, 3, 0], trim, { gloss: 0.5, rust: 0.3 }, 0.05);
  b.profile([[back - 0.01, 1.42], [5.95, 1.42], [5.95, 1.6], [back - 0.01, 1.66]], 2.476, trim, { gloss: 0.6, rust: 0.4 });
  b.block([0.34, 1.35, 0.5], [3.98, 1.27, 0.7], dark, plastic, 0.05); // air intake
  b.rod(0.09, 2.3, [3.98, 2.35, -0.85], 'y', '#aeb7be', { ...shiny, rust: 0.9 }, 10); // exhaust
  b.rod(0.13, 1.1, [3.98, 2.1, -0.85], 'y', '#6d767e', { gloss: 0.4, rust: 0.8 }, 10);
}

/** Point on the front of the cab: `up` along the windscreen, `out` in front of it. */
function onFront(top: Point, up: number, out: number): Point {
  const [dx, dy] = [top[0] - foot[0], top[1] - foot[1]];
  const length = Math.hypot(dx, dy);
  return [foot[0] + dx * up + (dy / length) * out, foot[1] + dy * up - (dx / length) * out];
}

function addFace(b: Builder, look: VehicleLook): void {
  const top = topOf(look);
  const pane = (from: number, to: number, out: number) => [onFront(top, from, -0.05), onFront(top, to, -0.05), onFront(top, to, out), onFront(top, from, out)];
  b.profile(pane(0.01, 0.97, 0.012), 2.36, dark, plastic);
  b.profile(pane(0.09, 0.9, 0.028), 2.22, window, glass);
  for (const z of [-0.55, 0.3]) {
    const [a, c] = [onFront(top, 0.08, 0.05), onFront(top, 0.2, 0.05)];
    b.bar([a[0], a[1], z], [c[0], c[1], z + 0.7], 0.03, '#0f1317');
  }
  const visor = onFront(top, 0.98, 0.14);
  b.block([0.28, 0.06, 2.26], [visor[0] - 0.03, visor[1] - 0.04, 0], '#20272e', { gloss: 0.8 }, 0.02, { z: -14 });
  b.box([0.03, 0.13, 0.56], [6.095, 0.52, 0], '#eef2f5', { gloss: 0.3 });
  if (look.headlights === 'round') addOldFace(b, look);
  else addNewFace(b);
  for (const side of [1, -1]) b.lamp([6.24, 1.04, side * 0.76], 1.3, '#ffe9bf');
  b.lightOnGround([9.8, 0], [7.5, 5.6], '#ffe2ae', 0.75);
}

// Plain grilles without a badge, because all brands in the game are invented

function addNewFace(b: Builder): void {
  b.block([0.1, 0.5, 1.9], [6.03, 1.34, 0], dark, plastic, 0.04);
  for (const y of [1.42, 1.56, 1.7]) b.box([0.05, 0.05, 1.66], [6.08, y, 0], '#cfd8df', shiny);
  b.box([0.05, 0.22, 1.1], [6.04, 0.94, 0], '#151a1f', plastic);
  for (const side of [1, -1]) {
    b.block([0.24, 0.36, 0.56], [5.99, 0.87, side * 0.9], '#1c2228', { gloss: 0.3 }, 0.06);
    b.block([0.24, 0.25, 0.29], [6.02, 0.925, side * 0.8], '#f4f8fb', { gloss: 1, glow: '#fff3d6' }, 0.05);
    b.block([0.24, 0.25, 0.13], [6.015, 0.925, side * 1.04], '#f39a26', { gloss: 0.9, glow: '#ff8a14', glowPower: 0.45 }, 0.04);
  }
}

/** Two round eyes beside a light grille. */
function addOldFace(b: Builder, { trim }: VehicleLook): void {
  b.block([0.1, 0.72, 1.34], [6.03, 0.94, 0], trim, { gloss: 0.6, rust: 0.5 }, 0.05);
  for (let i = 0; i < 5; i++) b.box([0.05, 0.07, 1.14], [6.07, 1.03 + i * 0.12, 0], '#20262c', plastic);
  for (const side of [1, -1]) {
    b.rod(0.25, 0.14, [6.04, 1.08, side * 0.92], 'x', trim, { gloss: 0.6, dirt: 0.3 }, 14);
    b.rod(0.2, 0.06, [6.12, 1.08, side * 0.92], 'x', '#fffdf2', { gloss: 1, dirt: 0, glow: '#ffeec4' }, 14);
    b.rod(0.09, 0.06, [6.08, 1.44, side * 0.98], 'x', '#f39a26', { gloss: 0.9, glow: '#ff8a14', glowPower: 0.45 }, 10);
  }
}

function addSpoiler(b: Builder, { cab, paint, trim }: VehicleLook): void {
  const coat: Look = { gloss: 0.75, rust: 0.4 };
  if (cab === 'large') {
    b.profile([[5.0, 3.7], [4.5, 3.98], [3.62, 4.1], [3.62, 3.7]], 2.3, paint, coat, 0.06);
    b.profile([[4.36, 3.78], [4.12, 3.97], [3.9, 3.97], [4.14, 3.78]], 2.31, trim, coat);
  } else {
    b.profile([[5.42, 3.02], [5.2, 3.24], [4.66, 3.72], [4.05, 4.04], [3.9, 4.04], [4.2, 3.02]], 2.2, paint, coat, 0.07);
    b.profile([[4.86, 3.12], [4.5, 3.66], [4.24, 3.8], [4.6, 3.12]], 2.21, trim, coat);
  }
}

function addExtraLights(b: Builder, { cab }: VehicleLook): void {
  const [x, y] = cab === 'large' ? [5.3, 3.72] : [5.5, 3.1];
  b.rod(0.035, 1.9, [x, y + 0.03, 0], 'z', '#cfd8df', shiny, 8);
  for (const z of [-0.75, -0.25, 0.25, 0.75]) {
    b.rod(0.15, 0.16, [x + 0.02, y + 0.16, z], 'x', '#20262c', { gloss: 0.6 }, 12);
    b.rod(0.125, 0.03, [x + 0.11, y + 0.16, z], 'x', '#f2f7fa', { gloss: 1, glow: '#fff1cc' }, 12);
    b.lamp([x + 0.22, y + 0.16, z], 0.9, '#ffe9bf');
  }
}

function addMirrors(b: Builder): void {
  for (const side of [1, -1]) {
    b.bar([5.72, 2.72, side * 1.12], [5.78, 2.74, side * 1.4], 0.05, dark, plastic);
    b.block([0.14, 0.62, 0.24], [5.78, 2.12, side * 1.42], dark, { gloss: 0.5 }, 0.05);
    b.box([0.01, 0.48, 0.17], [5.706, 2.19, side * 1.42], '#b9d3e6', { gloss: 1, metal: 0.6 });
  }
}
