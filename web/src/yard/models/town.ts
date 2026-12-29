import type { Group } from 'three';
import type { Nature } from '../outside';
import { yard, type YardPlan, type YardSize } from '../plan';
import { blend, Builder, type Vec } from './kit';
import { dark, glass, plastic, steel, window } from './looks';
import type { SiteStep } from '../plots';
import { addGrowth, newLand } from './growth';
import { leavesAround, matt, tree, warm } from './props';

type Tree = readonly [x: number, z: number, size: number];

/** What stands around the yard: the street in front of it, and the town on all sides. A yard that has grown has open land beside it, and a large one a motorway behind it. */
export function createTown(plan: YardPlan, nature: Nature, growth: SiteStep | null = null): Group {
  const b = new Builder();
  const { front, right, gate, street: { z } } = yard;
  const { size, left, back } = plan;
  const isSmall = size === 'small';
  b.rod(650, 0.2, [0, -0.2, 0], 'y', nature.grass, matt, 64);
  addStreet(b);

  // The houses on the right are the same in every size.
  terrace(b, -30, front + 1, (along) => ({ at: [right + 5.2, -0.1, along], turn: -90 }), 5, [1]);
  terrace(b, right + 2, 62, (x) => ({ at: [x, -0.1, z + 11.5], turn: 180 }), 4);
  if (size !== 'large') terrace(b, isSmall && !growth ? -62 : isSmall ? left : -27, 62, (x) => ({ at: [x, -0.1, back - 5.2], turn: 0 }), isSmall ? 0 : 4, [1]);
  // The houses on the left go away for the new land.
  if (isSmall && !growth) {
    terrace(b, back - 2, front + 1, (along) => ({ at: [left - 5.2, -0.1, along], turn: 90 }), 3);
    terrace(b, -62, left - 6, (x) => ({ at: [x, -0.1, z + 11.5], turn: 180 }), 2);
  }

  // Cars park at the far side, so that the lane to the gate is free.
  for (const [i, x] of [-33, -22, -10, 27, 38].entries()) car(b, [x, -0.03, z + 2.9], 0, i);
  const beside = [-28, -14, 16, 32];
  for (const [i, x] of beside.entries()) tree(b, [x, 0, z + 5.4], 0.8, i * 2 + 1, nature);
  const trees: Tree[] = [[-6, z + 12, 1.3], [4, z + 14, 1.5], [15, z + 12, 1.2], [-17, z + 14, 1.4], [47, 3, 1.7], ...land[size].filter(([x, along]) => !growth || x > left || x < left - newLand - 2 || along > front || along < back)];
  if (growth) addGrowth(b, plan, growth);
  trees.forEach(([x, along, tall], i) => tree(b, [x, -0.05, along], tall, i, nature));
  if (size === 'large') motorway(b, back - 27);
  if (nature.fallen) {
    trees.forEach(([x, along, tall], i) => { if (i % 3 !== 2) leavesAround(b, [x, -0.09, along], 2.6 * tall, isSmall ? 34 : 14, nature); });
    for (const x of beside) leavesAround(b, [x, 0.08, z + 5.4], 1.9, 18, nature);
    leavesAround(b, [-14, -0.02, z - 3.4], 1.2, 9, nature);
    leavesAround(b, [17, 0.08, front + 1.6], 1.4, 12, nature);
  }

  // Pavements, cut open at the gate
  for (const [from, to] of [[left - 56, gate.from - 0.7], [gate.to + 0.7, 80]] as const) {
    b.box([to - from, 0.14, 3.1], [(from + to) / 2, -0.06, front + 1.5], '#aeb5ba', matt);
  }
  b.box([136 - left, 0.14, 2.6], [(left - 56 + 80) / 2, -0.06, z + 5.4], '#aeb5ba', matt);
  return b.build();
}

/** Trees that depend on how far the yard reaches. */
const land: Record<YardSize, Tree[]> = {
  small: [[-10, -47, 1.8], [18, -48, 1.7], [-46, -5, 1.6]],
  medium: [
    [18, -48, 1.7], [-34, -35, 1.6], [-43, -33.5, 1.2], [-52, -36, 1.7], [-61, -34, 1.3], [-71, -35, 1.6], [-77, -24, 1.4], [-75, -12, 1.7], [-78, 0, 1.3], [-76, 12, 1.6],
    [-39, -46, 1.9], [-57, -48, 1.8], [-84, -34, 1.8], [-88, -8, 1.9], [-90, 14, 1.7], [-44, 40, 1.3], [-62, 42, 1.5], [-80, 41, 1.4],
  ],
  large: [
    [31, -38, 1.6], [38, -48, 1.8], [33, -58, 1.5], [-104, -50, 1.7], [-106, -36, 1.5], [-103, -20, 1.8], [-107, -6, 1.6], [-104, 11, 1.7], [-116, -44, 2], [-119, -14, 1.9], [-118, 12, 1.8],
    [-42, 40, 1.3], [-60, 42, 1.6], [-78, 40, 1.4], [-98, 42, 1.7], [-90, -112, 2.4], [-60, -109, 2.6], [-28, -113, 2.2], [4, -109, 2.7], [36, -112, 2.4], [66, -108, 2.6],
  ],
};

/** It runs on a bank, so that it can be seen over the halls. */
function motorway(b: Builder, middle: number): void {
  const [deck, width, long, line] = [3.4, 27, 640, '#f4f6f7'];
  b.place([0, 0, middle], { y: 90 }, () => {
    b.profile([[-width / 2 - 7, -0.15], [width / 2 + 7, -0.15], [width / 2, deck - 0.05], [-width / 2, deck - 0.05]], long, '#74925a', matt);
  });
  b.box([long, 0.14, width - 1], [0, deck - 0.09, middle], '#4d565f', matt);
  for (const side of [1, -1]) {
    for (const z of [2, 12.2]) b.box([long, 0.02, 0.22], [0, deck + 0.05, middle + side * z], line, matt);
    for (const z of [5.4, 8.8]) for (let x = -190; x < 191; x += 10) b.box([5, 0.02, 0.18], [x, deck + 0.05, middle + side * z], line, matt);
    for (const z of [0.8, 12.9]) {
      b.box([long, 0.3, 0.08], [0, deck + 0.45, middle + side * z], '#c3cbd1', steel);
      for (let x = -190; x < 191; x += 11.4) b.box([0.12, 0.6, 0.12], [x, deck, middle + side * z], '#8d979f', matt);
    }
  }
  gantry(b, -62, middle, deck, width);
  gantry(b, 34, middle, deck, width);
  const traffic = [[-128, 10.5], [-92, 7.1], [-54, 10.5], [-18, 10.5], [8, 3.7], [56, 10.5], [-144, -10.5], [-106, -7.1], [-70, -10.5], [-32, -3.7], [-4, -10.5], [38, -7.1], [78, -10.5]] as const;
  for (const [i, [x, lane]] of traffic.entries()) {
    (i % 3 === 0 || i === 10 ? lorry : car)(b, [x, deck + 0.05, middle + lane], lane > 0 ? 0 : 180, i);
  }
}

function lorry(b: Builder, at: Vec, turn: number, index: number): void {
  const paint = ['#e6eaed', '#d9a531', '#3d78b8', '#c9402f'][index % 4]!;
  b.place(at, { y: turn }, () => {
    b.box([9.2, 2.7, 2.4], [-1.6, 1.1, 0], blend(paint, '#ffffff', 0.4), matt);
    b.block([2, 2.7, 2.36], [4.7, 0.7, 0], paint, { gloss: 0.6 }, 0.14);
    b.box([0.06, 0.95, 2], [5.7, 2, 0], window, { gloss: 1 });
    b.box([9, 0.5, 1.2], [-0.6, 0.6, 0], dark, plastic);
    for (const x of [4.4, 1.6, -3, -4.2, -5.4]) b.rod(0.52, 2.36, [x, 0.52, 0], 'z', '#22262b', { ...matt, isInside: true }, 8);
    b.box([0.06, 0.2, 2], [5.72, 0.85, 0], '#f1f5f8', { gloss: 0.9, glow: '#fff1cc' });
    b.box([0.06, 0.2, 2.1], [-6.22, 0.85, 0], '#b3261e', { gloss: 0.8, glow: '#ff2a1a', glowPower: 0.8 });
    b.lightOnGround([9.5, 0], [8, 4], '#ffe2ae', 0.5);
  });
}

/** Signs over the motorway, with arrows instead of names. */
function gantry(b: Builder, x: number, z: number, deck: number, width: number): void {
  const [reach, line, blue] = [width / 2 + 0.6, '#f4f6f7', '#1660bf'];
  for (const side of [-reach, 0, reach]) b.box([0.4, 7.6, 0.4], [x, deck, z + side], '#8d979f', steel);
  for (const y of [6.6, 7.4]) b.box([0.24, 0.24, reach * 2], [x, deck + y, z], '#8d979f', steel);
  for (const side of [1, -1]) {
    b.box([0.2, 3, 9.6], [x, deck + 5.8, z + side * 7], blue, { gloss: 0.4 });
    for (const face of [0.11, -0.11]) {
      b.box([0.02, 2.7, 9.2], [x + face, deck + 5.95, z + side * 7], line, matt);
      b.box([0.04, 2.5, 9], [x + face, deck + 6.05, z + side * 7], blue, { gloss: 0.4, glow: blue, glowPower: 0.35 });
      for (const at of [-2.9, 0, 2.9]) {
        b.box([0.06, 1.1, 0.24], [x + face, deck + 6.95, z + side * 7 + at], line, { glow: '#ffffff', glowPower: 0.3 });
        b.box([0.06, 0.5, 0.5], [x + face, deck + 6.45, z + side * 7 + at], line, { glow: '#ffffff', glowPower: 0.3 }, { x: 45 });
      }
    }
  }
}

function addStreet(b: Builder): void {
  const { front, gate, street: { z } } = yard;
  const [line, road, width] = ['#f4f6f7', '#525b64', 8];
  b.box([600, 0.1, width], [0, -0.13, z], road, matt);
  for (const edge of [-1, 1]) b.box([600, 0.02, 0.18], [0, -0.03, z + edge * (width / 2 - 0.5)], line, matt);
  for (let x = -150; x < 151; x += 6) b.box([3, 0.02, 0.18], [x, -0.03, z], line, matt);
  for (let i = 0; i < 6; i++) b.box([0.55, 0.02, 7], [gate.to + 5 + i * 1.1, -0.02, z], line, matt);
  b.box([gate.to - gate.from + 1.4, 0.1, 3.6], [(gate.from + gate.to) / 2, -0.115, front + 1.5], road, matt); // the way in
}

const fronts = ['#e8d3b0', '#d9a58b', '#c9d3c0', '#e6e0d4', '#c98f74', '#b9c8d6', '#ecd9a8'];
const roofs = ['#a5523c', '#8c4a3a', '#6b5a55', '#b0603f'];

/** A town house with its front along Z. Only hinted: walls, roof and a few windows. */
function house(b: Builder, at: Vec, turn: number, index: number, width: number, sides: readonly number[]): void {
  const storeys = 2 + (index % 2);
  const h = storeys * 2.7 + 0.5;
  const d = 8;
  b.place(at, { y: turn }, () => {
    const wall = fronts[index % fronts.length]!;
    b.box([width, h, d], [0, 0, 0], wall, matt);
    b.box([width + 0.06, 0.6, d + 0.06], [0, 0, 0], blend(wall, '#3a3f45', 0.45), matt);
    b.place([0, h, 0], { y: 90 }, () => b.profile([[-d / 2 - 0.35, 0], [d / 2 + 0.35, 0], [0, 3.1]], width + 0.02, roofs[index % roofs.length]!, matt));
    if (index % 3 === 0) b.box([0.7, 1.5, 0.7], [width * 0.28, h + 1.9, -1], '#8a5442', matt);
    const across = Math.max(2, Math.round(width / 2.6));
    for (let floor = 0; floor < storeys; floor++) {
      for (let i = 0; i < across; i++) {
        const x = (i - (across - 1) / 2) * (width / across);
        const isDoor = floor === 0 && i === index % across;
        const lit = (index * 5 + floor * 3 + i * 7) % 5 < 2 ? 0.5 : 0.03;
        for (const side of sides) {
          if (isDoor && side > 0) b.box([1.1, 2.1, 0.1], [x, 0.05, d / 2], '#6b4a36', matt);
          else b.box([1.05, 1.35, 0.1], [x, 0.95 + floor * 2.7, (side * d) / 2], '#33475a', { ...glass, glow: warm, glowPower: lit });
        }
      }
    }
  });
}

/** Houses side by side, from one end of a street to the other. Nobody ever sees the back of those at the back and on the right of the yard. */
function terrace(b: Builder, from: number, to: number, place: (along: number) => { at: Vec; turn: number }, seed: number, sides: readonly number[] = [1, -1]): void {
  let at = from;
  for (let i = seed; at < to - 6; i++) {
    const width = Math.min(to - at, 7 + ((i * 3) % 4));
    const { at: spot, turn } = place(at + width / 2);
    house(b, spot, turn, i, width, sides);
    at += width;
  }
}

const carPaints = ['#c9402f', '#3d78b8', '#e6eaed', '#4b5661', '#d9a531'];

function car(b: Builder, at: Vec, turn: number, index: number): void {
  b.place(at, { y: turn }, () => {
    b.block([4.1, 0.7, 1.75], [0, 0.3, 0], carPaints[index % carPaints.length]!, { gloss: 0.7 }, 0.14);
    b.profile([[-1.65, 0.95], [1.05, 0.95], [0.5, 1.55], [-1.3, 1.55]], 1.5, window, { gloss: 1 }, 0.05);
    b.block([1.6, 0.08, 1.42], [-0.4, 1.52, 0], carPaints[index % carPaints.length]!, { gloss: 0.7 }, 0.03);
    for (const x of [-1.25, 1.25]) b.rod(0.33, 1.8, [x, 0.33, 0], 'z', '#22262b', { ...matt, isInside: true }, 8);
    b.box([0.05, 0.16, 1.4], [2.04, 0.62, 0], '#f1f5f8', { gloss: 0.9 });
    b.box([0.05, 0.14, 1.4], [-2.04, 0.64, 0], '#b3261e', { gloss: 0.8 });
  });
}
