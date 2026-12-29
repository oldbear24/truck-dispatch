import type { Group } from 'three';
import { yard, type YardPlan } from '../plan';
import type { SiteStep } from '../plots';
import { Builder } from './kit';
import { dark, steel, window } from './looks';
import { matt } from './props';
import { opening } from './yard';

/** How much of the new land is seen on the left, while the yard grows. */
export const newLand = 26;

const yellow = '#ffc22e';

/** The land beside the wall in three steps: earth, gravel with a way through the wall, and asphalt. */
export function addGrowth(b: Builder, plan: YardPlan, step: SiteStep): void {
  const [x1, x2, z1, z2] = [plan.left - newLand, plan.left - 0.4, plan.back + 1, yard.front - 0.5];
  const [w, d, mx, mz] = [x2 - x1, z2 - z1, (x1 + x2) / 2, (z1 + z2) / 2];
  const ground = { 1: '#9c7549', 2: '#a8a398', 3: '#a8a398' }[step];
  b.block([w, 0.3, d], [mx, -0.27, mz], ground, matt, 0.04);
  if (step === 1) {
    b.box([w - 5, 0.03, d - 8], [mx, 0.03, mz], '#8b6641', matt);
    for (const [x, z, size] of [[-6, -18, 1.3], [-17, -9, 1.6], [-20, 6, 1.1], [-9, 9, 0.9]] as const) {
      b.ball([3.4 * size, 2 * size, 3 * size], [plan.left + x, 0.3, z], '#a8825a', matt, x * 13);
      b.ball([2.2 * size, 1.5 * size, 2.4 * size], [plan.left + x + 1.8 * size, 0.2, z + 0.8 * size], '#94704a', matt, x * 7);
    }
    digger(b, plan.left - 11, -3);
  } else {
    // The way through the wall
    b.box([4, 0.04, opening.to - opening.from + 1], [plan.left, 0.01, (opening.from + opening.to) / 2], step === 3 ? '#5d666f' : '#a8a398', matt);
    for (let i = 0; i < 5; i++) b.rod(0.32, 3, [plan.left - 5, 0.34 + (i > 2 ? 0.6 : 0), -19 + (i % 3) * 0.7 + (i > 2 ? 0.35 : 0)], 'x', '#a9b4bc', { gloss: 0.4 }, 8);
    b.block([1.3, 0.8, 0.9], [plan.left - 4, 0.03, 8], '#c4714f', matt, 0.03);
    b.block([1.3, 0.8, 0.9], [plan.left - 5.6, 0.03, 8.3], '#c4714f', matt, 0.03);
  }
  if (step === 3) {
    // Asphalt comes in lanes. The last one is still black.
    for (const [i, x] of [-4.4, -12.6].entries()) b.box([8, 0.06, d - 2], [plan.left + x, 0.03, mz], i ? '#4c545c' : '#5d666f', matt);
    b.box([4, 0.06, (d - 2) * 0.55], [plan.left - 18.7, 0.03, z1 + 1 + (d - 2) * 0.275], '#3a4148', { gloss: 0.4 });
    for (let i = 0; i < 4; i++) b.box([0.18, 0.014, 12], [plan.left - 3 - i * 4.2, 0.09, 8], '#f4f6f7', matt);
  }
  // Barriers along the street
  for (let x = x1 + 1.4; x < x2; x += 2.6) {
    for (const side of [-0.8, 0.8]) b.box([0.12, 1.1, 0.4], [x + side, 0, z2 - 0.2], '#5b646d', matt);
    for (const y of [0.4, 0.8]) for (let i = 0; i < 4; i++) b.box([0.48, 0.24, 0.08], [x + (i - 1.5) * 0.48, y, z2 - 0.14], i % 2 ? '#f4f6f7' : '#d8402f', matt);
  }
  for (const x of [x1 + 1.4, mx, x2 - 1.4]) {
    b.rod(0.1, 0.2, [x, 1.25, z2 - 0.2], 'y', '#ff9f1c', { gloss: 0.8, glow: '#ff8a14' }, 8);
    b.lamp([x, 1.35, z2], 1.6, '#ff9a2a');
  }
  b.box([0.1, 5, 0.1], [mx, 0, z2 - 2], '#9aa5ae', steel);
  b.block([1, 0.36, 0.2], [mx, 4.9, z2 - 2.1], '#fff6df', { gloss: 0.6, glow: '#fff2d0' }, 0.04);
  b.lamp([mx, 5.1, z2 - 2.3], 3.6, '#fff0cf');
  b.lightOnGround([mx, mz + 4], [22, 22], '#ffe9bd', 0.6, 0.12);
}

function digger(b: Builder, x: number, z: number): void {
  b.place([x, 0.05, z], { y: 35 }, () => {
    for (const side of [-0.85, 0.85]) b.block([3, 0.7, 0.55], [0, 0, side], '#2b3036', matt, 0.18);
    b.block([2.3, 0.9, 1.8], [0.3, 0.8, 0], yellow, { gloss: 0.5 }, 0.1);
    b.block([1.1, 1.2, 0.9], [-0.4, 1.65, 0.42], '#e9edf0', { gloss: 0.4 }, 0.06);
    b.box([0.06, 0.75, 0.7], [-0.96, 1.95, 0.42], window, { gloss: 1 });
    b.bar([-0.6, 1.5, -0.4], [-2.7, 3.4, -0.4], 0.36, yellow, { gloss: 0.5 });
    b.bar([-2.7, 3.4, -0.4], [-4.5, 1.4, -0.4], 0.3, yellow, { gloss: 0.5 });
    b.block([0.9, 0.8, 1], [-4.6, 0.6, -0.4], '#59626b', steel, 0.12);
  });
}

/** The roller that drives up and down. It looks along X. */
export function createRoller(): Group {
  const b = new Builder();
  b.rod(0.72, 1.9, [1.5, 0.72, 0], 'z', '#8d979f', { gloss: 0.6, metal: 0.4 }, 16);
  b.box([1.7, 0.16, 0.14], [1.1, 0.72, 1.05], dark, steel);
  b.box([1.7, 0.16, 0.14], [1.1, 0.72, -1.05], dark, steel);
  for (const z of [-0.75, 0.75]) b.rod(0.62, 0.45, [-1.2, 0.62, z], 'z', '#22262b', matt, 12);
  b.block([2, 0.75, 1.6], [-0.9, 0.7, 0], '#ff9c2a', { gloss: 0.5 }, 0.1);
  for (const [x, z] of [[-1.3, 0.65], [-1.3, -0.65], [0, 0.65], [0, -0.65]] as const) b.box([0.08, 1.3, 0.08], [x, 1.4, z], dark, steel);
  b.block([1.8, 0.12, 1.7], [-0.6, 2.7, 0], '#ff9c2a', { gloss: 0.5 }, 0.03);
  b.rod(0.12, 0.2, [-0.6, 2.9, 0], 'y', '#ff9f1c', { gloss: 0.8, glow: '#ff8a14' }, 8);
  return b.build();
}
