import type { Group } from 'three';
import { Builder } from './kit';
import { dark, plastic, steel } from './looks';
import { barrel, matt } from './props';
import { plotSize } from './buildings';

const white = '#f4f6f7';
const red = '#d8402f';
const yellow = '#ffc22e';

/** A free plot: a clean field with corner posts, a rope and a sign with a plus. */
export function createFreePlot(): Group {
  const b = new Builder();
  const [w, d] = [plotSize.width / 2 - 0.5, plotSize.depth / 2 - 0.5];
  b.block([w * 2 + 0.6, 0.25, d * 2 + 0.6], [0, -0.2, 0], '#8aab62', matt, 0.04);
  for (const z of [d, -d]) for (let x = -w + 0.6; x < w; x += 1.75) b.box([1, 0.02, 0.16], [x + 0.1, 0.05, z - Math.sign(z) * 0.45], white, matt);
  for (const x of [w, -w]) for (let z = -d + 0.6; z < d; z += 1.75) b.box([0.16, 0.02, 1], [x - Math.sign(x) * 0.45, 0.05, z + 0.1], white, matt);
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
  b.box([0.96, 0.24, 0.05], [0, 1.98, 0.21], white, { glow: '#ffffff', glowPower: 0.3 });
  b.box([0.24, 0.96, 0.05], [0, 1.62, 0.212], white, { glow: '#ffffff', glowPower: 0.3 });
  return b.build('free-plot');
}

/** A building in work: steel frame, scaffold, crane and barriers. */
export function createSite(): Group {
  const b = new Builder();
  const [w, d] = [plotSize.width, plotSize.depth];
  b.block([w - 0.3, 0.25, d - 0.3], [0, -0.2, 0], '#c79f68', matt, 0.04);
  b.block([8.4, 0.35, 6.4], [-0.9, 0, -1.6], '#b8bfc3', matt, 0.04);

  // Steel frame, one bay not yet closed
  const beam = '#d9573a';
  for (const x of [-4.7, -0.9, 2.9]) {
    for (const z of [-4.4, 1.2]) b.box([0.26, x > 2 && z > 0 ? 2.4 : 4.6, 0.26], [x, 0.3, z], beam, steel);
    if (x < 2) b.box([0.26, 0.3, 5.86], [x, 4.75, -1.6], beam, steel);
  }
  for (const z of [-4.4, 1.2]) b.box([3.9, 0.3, 0.26], [-2.8, 4.75, z], beam, steel);
  b.box([3.9, 0.3, 0.26], [1, 4.75, -4.4], beam, steel);

  // Walls growing from the back
  for (const [x, z, long, h, turn] of [[-0.9, -4.45, 7.4, 2.6, 0], [-4.75, -2.6, 3.6, 1.8, 90]] as const) {
    for (let row = 0; row * 0.42 < h; row++) {
      b.block([long - (row > h / 0.42 - 2 ? 1.6 : 0), 0.4, 0.34], [x, 0.35 + row * 0.42, z], row % 2 ? '#c4714f' : '#b5633f', matt, 0.02, { y: turn });
    }
  }

  // Scaffold along the front
  for (const x of [-4.9, -3.1, -1.3]) for (const z of [1.75, 2.7]) b.rod(0.05, 5, [x, 2.5, z], 'y', '#9aa5ae', steel, 6);
  for (const y of [1.7, 3.5]) {
    b.box([4.1, 0.1, 1], [-3.1, y, 2.22], '#c99a5b', matt);
    b.box([3.7, 0.07, 0.07], [-3.1, y + 0.9, 2.7], '#9aa5ae', steel);
  }
  b.bar([-4.9, 0.1, 2.72], [-3.1, 1.7, 2.72], 0.07, '#9aa5ae', steel);
  b.bar([-3.1, 1.8, 2.72], [-1.3, 3.5, 2.72], 0.07, '#9aa5ae', steel);

  crane(b, 4.9, -3.6);

  // Material and a cement mixer
  for (let i = 0; i < 3; i++) b.box([2.4, 0.14, 0.3], [3.9, 0.05 + i * 0.16, 2.2 + i * 0.05], '#d2a463', matt, { y: 8 });
  b.block([1.2, 0.8, 0.8], [1.2, 0.05, 3.5], '#c4714f', matt, 0.02);
  b.block([1.2, 0.35, 0.8], [-0.2, 0.05, 3.6], '#c4714f', matt, 0.02);
  barrel(b, [5.3, 0.05, 0.6], '#3d78b8');
  b.rod(0.4, 0.8, [2.6, 1, 3.7], 'y', yellow, { gloss: 0.5 }, 10, 0.24);
  b.box([0.7, 0.6, 0.5], [2.6, 0.05, 3.7], dark, plastic);

  for (let x = -5.4; x <= 5.5; x += 2.16) barrier(b, x, d / 2 - 0.5);
  for (const x of [-5.4, 0, 5.4]) {
    b.rod(0.1, 0.2, [x, 1.25, d / 2 - 0.5], 'y', '#ff9f1c', { gloss: 0.8, glow: '#ff8a14' }, 8);
    b.lamp([x, 1.35, d / 2 - 0.3], 1.4, '#ff9a2a');
    b.lightOnGround([x, d / 2 - 0.3], [3.4, 2.6], '#ff9a2a', 0.4, 0.08);
  }
  b.lamp([4.9, 12.3, -3.6], 1.6, '#ff3a22');
  return b.build('site');
}

function barrier(b: Builder, x: number, z: number): void {
  for (const side of [-0.8, 0.8]) b.box([0.12, 1.1, 0.4], [x + side, 0, z], '#5b646d', matt);
  for (const y of [0.4, 0.8]) for (let i = 0; i < 4; i++) b.box([0.48, 0.24, 0.08], [x + (i - 1.5) * 0.48, y, z + 0.06], i % 2 ? white : red, matt);
}

function crane(b: Builder, x: number, z: number): void {
  b.block([1.8, 0.6, 1.8], [x, 0, z], '#a9b0b4', matt, 0.05);
  for (const dx of [-0.38, 0.38]) for (const dz of [-0.38, 0.38]) b.box([0.12, 10.4, 0.12], [x + dx, 0.6, z + dz], yellow, steel);
  for (let i = 0; i < 8; i++) {
    const [y, s] = [0.7 + i * 1.28, i % 2 ? 1 : -1];
    b.bar([x - 0.38 * s, y, z + 0.4], [x + 0.38 * s, y + 1.25, z + 0.4], 0.07, yellow, steel);
    b.bar([x + 0.4, y, z - 0.38 * s], [x + 0.4, y + 1.25, z + 0.38 * s], 0.07, yellow, steel);
    b.bar([x - 0.38 * s, y, z - 0.4], [x + 0.38 * s, y + 1.25, z - 0.4], 0.07, yellow, steel);
  }
  b.block([1, 1, 0.9], [x, 10.9, z + 0.1], white, { gloss: 0.4 }, 0.08);
  b.box([0.06, 0.5, 0.7], [x - 0.5, 11.2, z + 0.1], '#2c4257', { gloss: 1 });
  b.place([x, 11.9, z], { y: -22 }, () => {
    b.box([9.6, 0.12, 0.12], [-4.2, 0, 0.3], yellow, steel);
    b.box([9.6, 0.12, 0.12], [-4.2, 0, -0.3], yellow, steel);
    b.box([9, 0.1, 0.1], [-4, 0.65, 0], yellow, steel);
    for (let i = 0; i < 9; i++) b.bar([-8.8 + i, 0.08, i % 2 ? 0.3 : -0.3], [-8.2 + i, 0.68, 0], 0.07, yellow, steel);
    b.box([2.6, 0.14, 0.7], [1.8, 0, 0], yellow, steel);
    b.block([0.9, 1, 1], [2.5, -0.9, 0], '#8d979f', matt, 0.05);
    b.box([0.04, 4.6, 0.04], [-6, -4.6, 0], dark, steel);
    b.box([2.2, 0.24, 0.24], [-6, -5, 0], '#d9573a', steel);
  });
}
