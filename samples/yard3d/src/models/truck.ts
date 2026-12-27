import type { Group, Mesh } from 'three';
import { accent, arc, blend, Builder, type Look, type Point, type Vec } from './kit';
import { dark, glass, plastic, shiny, steel, window } from './looks';
import { createSolid } from './materials';
import { addTrailer } from './trailer';
import { addWheel, axleHeight, type WheelStyle } from './wheel';

export interface TruckOptions {
  paint: string;
  cab: 'small' | 'large';
  spoiler: boolean;
  sides: 'plain' | 'skirts' | 'tank';
  extraLights: boolean;
  wheels: WheelStyle;
  /** 0 is clean and new, 1 is dirty and rusty. */
  wear: number;
}

/** The truck with its trailer. It stands on the ground around the origin and looks along X. */
export function createTruck(options: TruckOptions): Group {
  const b = new Builder();
  addTractor(b, options);
  addTrailer(b, options);
  return b.build('truck', createSolid(options.wear));
}

/** Dirt and rust are drawn by the material, so this needs no new model. */
export function setWear(truck: Group, wear: number): void {
  const body = truck.children[0] as Mesh;
  (body.material as ReturnType<typeof createSolid>).userData.wear.value = wear;
}

const front = 6;
const rear = 3.72; // back of the large cab and of the floor under both cabs
const steer = 4.62;
const drive = 1.35;
const wheelRadius = 0.55;

function addTractor(b: Builder, options: TruckOptions): void {
  const { paint, wheels: style } = options;
  addChassis(b);
  addSides(b, options);
  // Straight parts leaned inwards together, so that nothing on the cab can stick out or sink in.
  b.shaped((p) => {
    p.z *= 1 - 0.03 * (p.x - rear) / 2.3 - 0.045 * Math.max(0, p.y - 1.25);
  }, () => {
    addFloor(b, options);
    addCab(b, options);
    addFace(b, options);
    if (options.spoiler) addSpoiler(b, options);
    if (options.extraLights) addExtraLights(b, options);
  });
  addMirrors(b);

  for (const side of [1, -1] as const) {
    addWheel(b, steer, 1.13, side, { style, paint, radius: wheelRadius, width: 0.36, hub: 'out' });
    addWheel(b, drive, 1.16, side, { style, paint, radius: wheelRadius, width: 0.64, hub: 'deep' });
  }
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
  // Air and power lines to the trailer
  for (const [z, colour] of [[0.24, '#d8362c'], [0.08, '#e8b92e'], [-0.1, '#2c3238']] as const) {
    b.bar([rear + 0.02, 1.75, z], [3.5, 1.45, z], 0.045, colour);
    b.bar([3.5, 1.45, z], [3.26, 1.7, z], 0.045, colour);
  }
}

function addSides(b: Builder, { sides, paint }: TruckOptions): void {
  if (sides === 'skirts') {
    b.block([1.72, 0.74, 2.44], [2.88, 0.36, 0], paint, { gloss: 0.7, rust: 0.5 }, 0.07);
    b.box([1.58, 0.07, 2.452], [2.88, 0.86, 0], accent(paint), { gloss: 0.6 });
    b.box([1.6, 0.1, 2.36], [2.88, 0.27, 0], dark, plastic);
    return;
  }
  b.box([1.5, 0.05, 1.5], [2.88, 1.0, 0], '#4a525b', steel);
  for (const side of [1, -1]) {
    const z = side * 0.86;
    if (sides === 'tank') {
      addTank(b, [2.9, 0.34, z], 1.52, 0.68);
      b.rod(0.08, 0.06, [2.75, 0.76, side * 1.15], 'z', '#2e6fd0', { gloss: 0.5 }, 10);
    } else if (side > 0) {
      addTank(b, [3.2, 0.42, z], 0.8, 0.56);
      b.rod(0.07, 0.05, [3.36, 0.76, 1.15], 'z', dark, plastic, 10);
    } else {
      b.block([0.62, 0.5, 0.5], [3.28, 0.44, z], '#3b434c', plastic, 0.05);
      b.rod(0.15, 0.6, [2.5, 0.66, z], 'x', '#59626b', steel, 12);
    }
  }
}

/** A fuel tank with rounded edges and two straps. */
function addTank(b: Builder, [x, y, z]: Vec, long: number, high: number): void {
  const section = (w: number, h: number, cut: number): Point[] => [
    [-w, cut - h], [cut - w, -h], [w - cut, -h], [w, cut - h], [w, h - cut], [w - cut, h], [cut - w, h], [-w, h - cut],
  ];
  b.place([x, y + high / 2, z], { y: 90 }, () => {
    b.profile(section(0.29, high / 2, 0.13), long, '#dce3e9', shiny, 0.03);
    for (const at of [-0.28, 0.28]) b.profile(section(0.302, high / 2 + 0.012, 0.135), 0.07, '#555e67', steel, 0, at * long);
  });
}

/** Wheel arch, steps and bumper. The same under both cabs. */
function addFloor(b: Builder, { paint }: TruckOptions): void {
  const arch = arc([steer, 0.55], 0.7, 0, 156, 9);
  b.profile([[front + 0.05, 0.62], [front + 0.05, 1.27], [rear, 1.27], [rear, 0.84], ...arch.reverse(), [steer + 0.7, 0.62]], 2.46, blend(paint, '#0c1118', 0.12), { gloss: 0.65, rust: 0.8 }, 0.05);
  b.profile(
    [...arc([steer, 0.55], 0.74, 4, 153, 9), ...arc([steer, 0.55], 0.69, 153, 4, 9)], 2.52, dark, plastic);
  b.block([0.78, 0.44, 2.5], [front - 0.3, 0.34, 0], dark, plastic, 0.09);
  for (const y of [0.5, 0.86]) b.box([0.5, 0.05, 2.53], [front - 0.42, y, 0], '#9aa5ae', shiny);
}

function addCab(b: Builder, { cab, paint }: TruckOptions): void {
  const coat: Look = { gloss: 0.75, rust: 0.75 };
  const large = cab === 'large';
  const back = large ? rear : 4.2;
  const outline: Point[] = large
    ? [[back, 1.25], [6.03, 1.25], [6.06, 1.95], [5.78, 3], [5.42, 3.58], [5.05, 3.72], [back, 3.72]]
    : [[back, 1.25], [6.03, 1.25], [6.06, 1.95], [5.81, 2.86], [5.55, 3.04], [back, 3.04]];
  b.profile(outline, 2.46, paint, coat, 0.08);

  const top = large ? 2.86 : 2.74;
  // Windows, seams and stripes are slabs through the whole cab, so one part makes both sides.
  b.profile([[4.86, 2.02], [5.35, 2.02], [5.5, 1.88], [5.88, 1.88], [5.66, top], [4.86, top]], 2.49, dark, plastic);
  b.profile([[4.92, 2.08], [5.38, 2.08], [5.53, 1.94], [5.8, 1.94], [5.6, top - 0.06], [4.92, top - 0.06]], 2.51, window, glass);
  for (const x of [4.76, 5.9]) b.box([0.025, x > 5 ? 0.6 : 1.5, 2.475], [x, 1.29, 0], blend(paint, '#0c1118', 0.55));
  b.box([0.2, 0.06, 2.51], [4.98, 1.74, 0], dark, plastic);
  if (large) {
    b.profile([[3.8, 1.4], [4.25, 1.4], [4.68, 3.4], [4.23, 3.4]], 2.476, accent(paint), { gloss: 0.7 });
  } else {
    b.block([0.34, 1.35, 0.5], [3.98, 1.27, 0.7], dark, plastic, 0.05); // air intake behind the small cab
    b.box([0.02, 0.16, 0.4], [3.8, 2.36, 0.7], '#11151a');
  }
}

/** Point on the front of the cab: `up` along the edge from `a` to `b`, `out` in front of it. */
function onFront(a: Point, b: Point, up: number, out: number): Point {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(dx, dy);
  return [a[0] + dx * up + (dy / length) * out, a[1] + dy * up - (dx / length) * out];
}

function addFace(b: Builder, { cab }: TruckOptions): void {
  const foot: Point = [6.06, 1.95];
  const top: Point = cab === 'large' ? [5.78, 3] : [5.81, 2.86];
  const pane = (from: number, to: number, out: number): Point[] =>
    [onFront(foot, top, from, -0.05), onFront(foot, top, to, -0.05), onFront(foot, top, to, out), onFront(foot, top, from, out)];
  b.profile(pane(0.01, 0.97, 0.012), 2.36, dark, plastic);
  b.profile(pane(0.09, 0.9, 0.028), 2.22, window, glass);
  for (const z of [-0.55, 0.3]) {
    const [a, c] = [onFront(foot, top, 0.08, 0.05), onFront(foot, top, 0.2, 0.05)];
    b.bar([a[0], a[1], z], [c[0], c[1], z + 0.7], 0.03, '#0f1317');
  }
  const visor = onFront(foot, top, 0.98, 0.14);
  b.block([0.28, 0.06, 2.26], [visor[0] - 0.03, visor[1] - 0.04, 0], '#20272e', { gloss: 0.8 }, 0.02, { z: -14 });

  // A plain grille without a badge, because all brands in the game are invented
  b.block([0.1, 0.5, 1.9], [6.03, 1.34, 0], dark, plastic, 0.04);
  for (const y of [1.42, 1.56, 1.7]) b.box([0.05, 0.05, 1.66], [6.08, y, 0], '#cfd8df', shiny);
  b.box([0.05, 0.22, 1.1], [6.04, 0.94, 0], '#151a1f', plastic);
  b.box([0.03, 0.13, 0.56], [6.095, 0.52, 0], '#eef2f5', { gloss: 0.3 });

  for (const side of [1, -1]) {
    b.block([0.24, 0.36, 0.56], [5.99, 0.87, side * 0.9], '#1c2228', { gloss: 0.3 }, 0.06);
    b.block([0.24, 0.25, 0.29], [6.02, 0.925, side * 0.8], '#f4f8fb', { gloss: 1, dirt: 0.5, glow: '#fff3d6' }, 0.05);
    b.block([0.24, 0.25, 0.13], [6.015, 0.925, side * 1.04], '#f39a26', { gloss: 0.9, dirt: 0.5, glow: '#ff8a14', glowPower: 0.45 }, 0.04);
    b.rod(0.075, 0.06, [6.085, 0.58, side * 0.86], 'x', '#e6edf2', { gloss: 1, glow: '#fff3d6', glowPower: 0.5 }, 10);
    b.lamp([6.24, 1.04, side * 0.76], 1.3, '#ffe9bf');
  }
  b.lightOnGround([9.8, 0], [7.5, 5.6], '#ffe2ae', 0.75);
}

function addSpoiler(b: Builder, { cab, paint }: TruckOptions): void {
  const coat: Look = { gloss: 0.75, rust: 0.4 };
  const stripe = accent(paint);
  if (cab === 'large') {
    b.profile([[5.0, 3.7], [4.5, 3.98], [3.62, 4.1], [3.62, 3.7]], 2.3, paint, coat, 0.06);
    b.profile([[4.36, 3.78], [4.12, 3.97], [3.9, 3.97], [4.14, 3.78]], 2.31, stripe, coat);
  } else {
    b.profile([[5.42, 3.02], [5.2, 3.24], [4.66, 3.72], [4.05, 4.04], [3.9, 4.04], [4.2, 3.02]], 2.2, paint, coat, 0.07);
    b.profile([[4.86, 3.12], [4.5, 3.66], [4.24, 3.8], [4.6, 3.12]], 2.21, stripe, coat);
  }
  const back = cab === 'large' ? 3.74 : 4.22;
  const height = cab === 'large' ? 3.66 : 3;
  for (const side of [1, -1]) b.profile([[back, 1.3], [back, height], [back - 0.3, height - 0.12], [back - 0.3, 1.3]], 0.06, paint, coat, 0.015, side * 1.18);
}

function addExtraLights(b: Builder, { cab, spoiler }: TruckOptions): void {
  const lens: Look = { gloss: 1, dirt: 0.5, glow: '#fff1cc' };
  const [x, y] = cab === 'large' ? [5.3, 3.72] : [5.5, 3.1];
  b.rod(0.035, 1.9, [x, y + 0.03, 0], 'z', '#cfd8df', shiny, 8);
  for (const z of [-0.75, -0.25, 0.25, 0.75]) {
    b.rod(0.15, 0.16, [x + 0.02, y + 0.16, z], 'x', '#20262c', { gloss: 0.6 }, 14);
    b.rod(0.125, 0.03, [x + 0.11, y + 0.16, z], 'x', '#f2f7fa', lens, 14);
    b.lamp([x + 0.22, y + 0.16, z], 0.9, '#ffe9bf');
  }
  const deck = cab === 'large' ? (spoiler ? 4.08 : 3.72) : spoiler ? 4.02 : 3.04;
  for (const z of [-0.85, 0.85]) {
    b.rod(0.09, 0.2, [cab === 'large' ? 3.95 : 4.32 - (spoiler ? 0.33 : 0), deck + 0.1, z], 'y', '#ff9f1c', { gloss: 0.8, glow: '#ff8a14' }, 10, 0.075);
    b.lamp([cab === 'large' ? 3.95 : 4.32 - (spoiler ? 0.33 : 0), deck + 0.12, z], 1, '#ff8a14');
  }
  b.block([0.1, 0.16, 1.5], [6.12, 0.76, 0], '#cfd8df', shiny, 0.03);
  for (const z of [-0.5, 0.5]) {
    b.rod(0.13, 0.08, [6.2, 0.84, z], 'x', '#f2f7fa', lens, 14);
    b.lamp([6.34, 0.84, z], 0.8, '#ffe9bf');
  }
  b.lightOnGround([10.5, 0], [9, 8], '#ffe2ae', 0.4);
}

function addMirrors(b: Builder): void {
  for (const side of [1, -1]) {
    b.bar([5.72, 2.72, side * 1.12], [5.78, 2.74, side * 1.4], 0.05, dark, plastic);
    b.block([0.14, 0.62, 0.24], [5.78, 2.12, side * 1.42], dark, { gloss: 0.5 }, 0.05);
    b.box([0.01, 0.48, 0.17], [5.706, 2.19, side * 1.42], '#b9d3e6', { gloss: 1, metal: 0.6 });
  }
}
