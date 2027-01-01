import type { Group } from 'three';
import { type LandKind, landPlans, track } from '../landPlan';
import type { Nature } from '../outside';
import type { YardSize } from '../plan';
import { Builder } from './kit';
import { bollard, lampPost, matt, pane, tree } from './props';
import { rails } from './works';

// What is around the land of a line: the terminal with its containers, the airport, or the port with its river.

const boxes = ['#b5342f', '#2f6fb0', '#d9902f', '#4b8f5a', '#8a939a', '#e0d6c4'];
const tin = { gloss: 0.45, metal: 0.25 };
const concrete = '#9aa1a5';

/** Stacks of containers in rows, as they stand at every terminal. */
function stacks(b: Builder, x0: number, count: number, z: number, seed: number): void {
  for (let i = 0; i < count; i++) {
    const high = 1 + ((i * 7 + seed * 5) % 3);
    for (let k = 0; k < high; k++) b.block([12, 2.5, 2.44], [x0 + i * 13, -0.1 + k * 2.55, z], boxes[(i * 3 + k * 5 + seed) % boxes.length]!, tin, 0.05);
  }
}
/** A long hall with gates, which belongs to somebody else. */
function hall(b: Builder, x: number, z: number, wide: number, deep: number, high: number, colour: string): void {
  b.box([wide, high, deep], [x, -0.1, z], '#d3dadf', { gloss: 0.2 });
  b.box([wide + 0.4, 0.7, deep + 0.4], [x, high - 0.3, z], colour, matt);
  for (let i = 0; i < Math.floor(wide / 8); i++) b.box([4.4, 4.2, 0.1], [x - wide / 2 + 5 + i * 8, -0.1, z + deep / 2 + 0.05], '#7b8790', tin);
}

/** @param nature Trees, grass and fallen leaves of the season. */
export function createLandTown(kind: LandKind, size: YardSize, nature: Nature): Group {
  const b = new Builder();
  const { wide, deep } = landPlans[size];
  const [right, left] = [wide / 2, -wide / 2];
  // The water is lower than everything else, so the ground ends at the quay.
  if (kind === 'boat') {
    b.box([1300, 0.2, 650], [0, -0.3, -325], nature.grass, matt);
    b.box([1300, 0.2, 560], [0, -0.3, 370], nature.grass, matt);
    b.box([1300, 0.2, 96], [0, -2.3, 45], '#3d6a80', { gloss: 0.85, isDry: true }); // no snow lies on a river
    b.box([1300, 2.6, 1], [0, -2.6, -0.4], '#838c93', matt);
    b.box([1300, 1.9, 3], [0, -2.2, 89], '#8d8a78', matt);
    for (const s of [-1, 1]) for (let x = wide / 2 + 9; x < wide / 2 + 90; x += 16) bollard(b, [s * x, 0, -1]);
    for (let i = 0; i < 22; i++) tree(b, [-170 + i * 16 + ((i * 5) % 7), -0.1, 97 + ((i * 11) % 9)], 1.2 + ((i * 3) % 4) * 0.15, i, nature);
  } else b.rod(650, 0.2, [0, -0.25, 0], 'y', nature.grass, matt, 64);

  // Paved ground around the land, with a road behind it that leads to the gate
  const front = kind === 'plane' ? 78 : kind === 'train' ? 26 : 0;
  b.box([wide + 190, 0.1, deep + 26 + front], [0, -0.16, (front - deep - 26) / 2], concrete, matt);
  b.box([wide + 190, 0.02, 7], [0, -0.06, -deep - 8], '#565f67', matt);
  for (let x = -wide / 2 - 90; x < wide / 2 + 90; x += 9) b.box([4, 0.01, 0.16], [x, -0.035, -deep - 8], '#f4f6f7', matt);
  b.box([7, 0.02, 14], [right + 9, -0.06, -deep - 1], '#565f67', matt);

  if (kind === 'train') {
    for (const [x0, x1] of [[left - 95, left], [right, right + 95]] as const) rails(b, x0, x1, track);
    for (const z of [4.6, 10.2]) { b.box([wide + 190, 0.03, 3.4], [0, -0.07, z], '#857a6e', matt); rails(b, left - 95, right + 95, z); }
    stacks(b, left - 84, Math.floor((wide + 168) / 13), 19, 1);
    stacks(b, left - 78, Math.floor((wide + 156) / 13), 23, 2);
  }
  if (kind === 'plane') {
    for (let x = left - 80; x <= right + 80; x += 20) b.box([0.12, 0.01, front], [x, -0.05, front / 2], '#868d91', matt);
    b.box([wide + 190, 0.012, 0.4], [0, -0.045, 46], '#f0b822', matt);
    b.box([1200, 0.02, 30], [0, -0.13, 112], '#4f575e', matt);
    for (let x = -240; x < 240; x += 30) b.box([15, 0.01, 0.9], [x, -0.1, 112], '#f4f6f7', matt);
    // The terminal for the passengers, and the tower
    const x = right + 62;
    b.box([66, 8, 20], [x, -0.1, -16], '#dfe4e7', { gloss: 0.25 });
    b.box([68, 0.8, 23], [x, 7.9, -15], '#7f8b94', matt);
    for (let i = 0; i < 9; i++) pane(b, [x - 28 + i * 7, 3.6, -5.9], [6, 4.4], ((i * 7) % 5) / 5);
    const tower = left - 34;
    b.rod(2.4, 20, [tower, 9.9, -20], 'y', '#e6ebee', matt, 16);
    b.rod(4.6, 3.6, [tower, 21.6, -20], 'y', '#3c5a6e', { gloss: 0.85, glow: '#ffe2ad', glowPower: 0.5 }, 16, 5.4);
    b.rod(5.6, 0.7, [tower, 23.7, -20], 'y', '#7f8b94', matt, 16);
  }
  if (kind === 'boat') {
    stacks(b, left - 84, 6, -8, 1);
    stacks(b, right + 10, 6, -8, 2);
    stacks(b, right + 10, 6, -12, 4);
  }
  if (kind !== 'plane') { hall(b, left - 46, -deep + 9, 62, 20, 8.5, '#3b7fcb'); hall(b, right + 62, -deep + 9, 54, 20, 7.5, '#e8683a'); }
  for (const x of [left - 40, left - 8, right + 24, right + 70]) lampPost(b, [x, 0, -deep - 3.6], 180);
  for (let i = 0; i < 26; i++) tree(b, [-wide / 2 - 86 + i * ((wide + 172) / 25) + ((i * 5) % 5), -0.1, -deep - 20 - ((i * 13) % 11)], 1.1 + ((i * 7) % 5) * 0.14, i, nature);
  return b.build();
}
