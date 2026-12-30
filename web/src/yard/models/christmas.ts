import type { Group } from 'three';
import { modelOf, type Vehicle, type VehicleId } from '../../garage/catalogue/vehicles';
import { yard, type YardPlan } from '../plan';
import { sizeOf } from '../vehicle';
import { Builder, type Vec } from './kit';
import { matt } from './props';

// Christmas lights. By day they are only small coloured lamps.

const colours = ['#ff4d3d', '#ffc23d', '#4fc26b', '#4a9dff', '#ff8ad0'];

/** A string of lamps between two points, which hangs through a little. */
export function string(b: Builder, from: Vec, to: Vec, sag: number, start = 0, size = 0.15): void {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const count = Math.max(1, Math.round(length / 0.95));
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const at = from.map((v, axis) => v + (to[axis]! - v) * t) as Vec;
    at[1] -= sag * 4 * t * (1 - t);
    const colour = colours[(start + i) % colours.length]!;
    b.box([size, size, size], at, colour, { gloss: 0.6, glow: colour, isDry: true }, { y: 45 });
    b.lamp([at[0], at[1] + size / 2, at[2]], 0.75, colour);
  }
}

/** Lights along the wall and the kennel, and a tree at the wall. */
export function addChristmas(b: Builder, plan: YardPlan): void {
  const { gate } = yard;
  const [left, right, back, z] = [plan.left + 0.3, yard.right - 0.3, plan.back + 0.3, yard.front - 0.3];
  const runs = [[[left, z], [left, back]], [[left, back], [right, back]], [[right, back], [right, z]], [[right, z], [gate.to, z]], [[gate.from, z], [left, z]]] as const;
  runs.forEach(([[x1, z1], [x2, z2]], run) => {
    // As far apart as the posts of the wall
    const spans = Math.round(Math.hypot(x2 - x1, z2 - z1) / 4.6);
    for (let i = 0; i < spans; i++) {
      const at = (k: number): Vec => [x1 + ((x2 - x1) * k) / spans, 2.5, z1 + ((z2 - z1) * k) / spans];
      string(b, at(i), at(i + 1), 0.2, run + i * 2);
    }
  });
  string(b, [gate.from, 3.3, z], [gate.to, 3.3, z], -1.7, 3); // an arch over the gate, high enough for trucks
  addTree(b, [plan.tree.x, 0, plan.tree.z]);
}

function addTree(b: Builder, [x, y, z]: Vec): void {
  b.rod(0.3, 0.8, [x, y + 0.4, z], 'y', '#6b4a30', matt, 8);
  const layers = [[2.1, 2.4, 0.7], [1.65, 2.2, 2.1], [1.15, 2, 3.5]] as const;
  layers.forEach(([r, h, at], layer) => {
    b.rod(r, h, [x, y + at + h / 2, z], 'y', '#3f7a4a', matt, 9, 0.06);
    const count = 11 - layer * 3;
    for (let i = 0; i < count; i++) {
      const turn = (i / count) * Math.PI * 2 + layer;
      const spot: Vec = [x + Math.cos(turn) * r * 0.94, y + at + 0.1 + (i % 2) * 0.12, z + Math.sin(turn) * r * 0.94];
      const colour = colours[(i + layer) % colours.length]!;
      b.ball([0.26, 0.26, 0.26], spot, colour, { gloss: 0.8, glow: colour, isDry: true });
      b.lamp(spot, 0.9, colour);
    }
  });
  const star: Vec = [x, y + 5.5, z];
  for (const z45 of [0, 45]) b.box([0.5, 0.5, 0.12], star, '#ffd257', { gloss: 0.6, glow: '#ffd257', isDry: true }, { z: z45, y: -26 });
  b.lamp([x, y + 5.75, z], 2.4, '#ffd48a');
  b.lightOnGround([x, z], [9, 9], '#ffc879', 0.4);
}

/** The front of each truck below its windscreen. */
const noses: Partial<Record<VehicleId, number>> = { bozena: 4.48, regional: 4.8, longhaul: 4.85, heavy: 5.17 };

/** Lights around the roof of a vehicle or a trailer, and below the windows of a truck. They also shine while it is parked. */
export function createFairyLights(vehicle: Vehicle): Group {
  const b = new Builder();
  const { model } = vehicle;
  const { y: high, z: wide } = sizeOf({ vehicle, trailer: null });
  const nose = noses[model];
  if (nose) {
    for (const side of [1.3, -1.3]) string(b, [nose - 2.2, 1.8, side], [nose - 0.5, 1.8, side], 0, side > 0 ? 0 : 2);
    string(b, [nose, 1.8, -0.95], [nose, 1.8, 0.95], 0, 1);
  } else if (modelOf(model).kind === 'trailer') {
    for (const side of [wide + 0.02, -wide - 0.02]) string(b, [-7.35, high - 0.26, side], [1.8, high - 0.26, side], 0, side > 0 ? 0 : 2);
    string(b, [-7.54, high - 0.2, -1.2], [-7.54, high - 0.2, 1.2], 0, 1);
  } else {
    const [y, z, back, front] = model === 'flea' ? [1.9, 0.76, -1.95, 1.2] : [2.4, 0.9, -2.5, 0.7];
    for (const side of [z, -z]) string(b, [back, y, side], [front, y, side], 0, side > 0 ? 0 : 2, 0.12);
  }
  return b.build();
}
