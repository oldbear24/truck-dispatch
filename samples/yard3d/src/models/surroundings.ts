import { blend, type Builder, type Vec } from './kit';
import { dark, glass, plastic, steel, window } from './looks';
import type { YardPlan } from './plans';
import { matt, tree, warm } from './props';

/** What stands around a yard. Only the outside, so that a yard can be moved to another place. */

const line = '#f4f6f7';
const road = '#525b64';
type Tree = [x: number, z: number, size: number];

export function addSurroundings(b: Builder, plan: YardPlan): void {
  b.rod(650, 0.2, [0, -0.2, 0], 'y', '#7a9858', matt, 64);
  ({ country, town, motorway })[plan.surroundings](b, plan);
}

function trees(b: Builder, list: Tree[]): void {
  list.forEach(([x, z, size], i) => tree(b, [x, -0.05, z], size, i));
}

/** The road in front of the gate, with the way in. */
function frontRoad(b: Builder, { half, gate }: YardPlan, gap: number, width: number): number {
  const z = half.z + gap + width / 2;
  b.box([600, 0.1, width], [0, -0.13, z], road, matt);
  for (const edge of [-1, 1]) b.box([600, 0.02, 0.18], [0, -0.03, z + edge * (width / 2 - 0.5)], line, matt);
  for (let x = -150; x < 151; x += 6) b.box([3, 0.02, 0.18], [x, -0.03, z], line, matt);
  b.box([gate.to - gate.from + 1.4, 0.1, gap + 0.6], [(gate.from + gate.to) / 2, -0.115, half.z + gap / 2], road, matt);
  return z;
}

function country(b: Builder, plan: YardPlan): void {
  frontRoad(b, plan, 4.5, 9);
  trees(b, [
    [-37, -20, 1.5], [-38, -9, 1.2], [-36.5, 2, 1.6], [-38, 13, 1.3], [-28, -26, 1.4], [-17, -27, 1.7], [-3, -26, 1.3], [9, -27, 1.6], [20, -26, 1.2],
    [31, -27, 1.7], [38, -18, 1.4], [37, -5, 1.6], [38.5, 7, 1.2], [37, 17, 1.5], [-46, -22, 1.9], [46, -24, 1.8], [-48, 4, 1.7], [49, 8, 1.8], [-30, 42, 1.6],
    [-14, 44, 1.4], [12, 43, 1.7], [30, 42, 1.4], [44, 40, 1.6], [-46, 41, 1.5], [-10, -36, 1.8], [24, -37, 1.7],
  ]);
}

// Town

const fronts = ['#e8d3b0', '#d9a58b', '#c9d3c0', '#e6e0d4', '#c98f74', '#b9c8d6', '#ecd9a8'];
const roofs = ['#a5523c', '#8c4a3a', '#6b5a55', '#b0603f'];

/** A town house with its front along Z. Only hinted: walls, roof and a few windows. */
function house(b: Builder, at: Vec, turn: number, index: number, width: number): void {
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
        for (const side of [1, -1]) {
          if (isDoor && side > 0) b.box([1.1, 2.1, 0.1], [x, 0.05, d / 2], '#6b4a36', matt);
          else b.box([1.05, 1.35, 0.1], [x, 0.95 + floor * 2.7, (side * d) / 2], '#33475a', { ...glass, glow: warm, glowPower: lit });
        }
      }
    }
  });
}

/** Houses side by side, from one end of a street to the other. */
function terrace(b: Builder, from: number, to: number, place: (along: number) => { at: Vec; turn: number }, seed: number): void {
  let at = from;
  for (let i = seed; at < to - 6; i++) {
    const width = Math.min(to - at, 7 + ((i * 3) % 4));
    const { at: spot, turn } = place(at + width / 2);
    house(b, spot, turn, i, width);
    at += width;
  }
}

function town(b: Builder, plan: YardPlan): void {
  const { half, gate } = plan;
  const z = frontRoad(b, plan, 3, 8);
  // Pavements, cut open at the gate
  for (const [from, to] of [[-80, gate.from - 0.7], [gate.to + 0.7, 80]] as const) {
    b.box([to - from, 0.14, 3.1], [(from + to) / 2, -0.06, half.z + 1.5], '#aeb5ba', matt);
  }
  b.box([160, 0.14, 2.6], [0, -0.06, z + 5.4], '#aeb5ba', matt);
  for (let i = 0; i < 6; i++) b.box([0.55, 0.02, 7], [gate.to + 5 + i * 1.1, -0.02, z], line, matt);

  terrace(b, -62, 62, (x) => ({ at: [x, -0.1, -half.z - 5.2], turn: 0 }), 0);
  terrace(b, -half.z - 2, half.z + 1, (along) => ({ at: [-half.x - 5.2, -0.1, along], turn: 90 }), 3);
  terrace(b, -half.z - 2, half.z + 1, (along) => ({ at: [half.x + 5.2, -0.1, along], turn: -90 }), 5);
  terrace(b, -62, -half.x - 6, (x) => ({ at: [x, -0.1, z + 11.5], turn: 180 }), 2);
  terrace(b, half.x + 2, 62, (x) => ({ at: [x, -0.1, z + 11.5], turn: 180 }), 4);

  for (const [i, x] of [-33, -22, -10, 27, 38].entries()) car(b, [x, -0.03, i % 2 ? z + 2 : z - 2], i % 2 ? 0 : 180, i);
  for (const [i, x] of [-28, -14, 16, 32].entries()) tree(b, [x, 0, z + 5.4], 0.8, i * 2 + 1);
  trees(b, [[-6, z + 12, 1.3], [4, z + 14, 1.5], [15, z + 12, 1.2], [-17, z + 14, 1.4], [-10, -half.z - 19, 1.8], [18, -half.z - 20, 1.7], [-46, -5, 1.6], [47, 3, 1.7]]);
}

const carPaints = ['#c9402f', '#3d78b8', '#e6eaed', '#4b5661', '#d9a531'];

export function car(b: Builder, at: Vec, turn: number, index: number): void {
  b.place(at, { y: turn }, () => {
    b.block([4.1, 0.7, 1.75], [0, 0.3, 0], carPaints[index % carPaints.length]!, { gloss: 0.7 }, 0.14);
    b.profile([[-1.65, 0.95], [1.05, 0.95], [0.5, 1.55], [-1.3, 1.55]], 1.5, window, { gloss: 1 }, 0.05);
    b.block([1.6, 0.08, 1.42], [-0.4, 1.52, 0], carPaints[index % carPaints.length]!, { gloss: 0.7 }, 0.03);
    for (const x of [-1.25, 1.25]) b.rod(0.33, 1.8, [x, 0.33, 0], 'z', '#22262b', matt, 10);
    b.box([0.05, 0.16, 1.4], [2.04, 0.62, 0], '#f1f5f8', { gloss: 0.9, glow: '#fff1cc', glowPower: 0.8 });
    b.box([0.05, 0.14, 1.4], [-2.04, 0.64, 0], '#b3261e', { gloss: 0.8, glow: '#ff2a1a', glowPower: 0.6 });
  });
}

// Motorway

function motorway(b: Builder, plan: YardPlan): void {
  const { half } = plan;
  frontRoad(b, plan, 4.5, 10);
  const [middle, deck, width] = [-half.z - 32, 3.4, 27];
  const long = 640;

  // The motorway runs on a bank, so it can be seen over the halls
  b.place([0, 0, middle], { y: 90 }, () => {
    b.profile([[-width / 2 - 7, -0.1], [width / 2 + 7, -0.1], [width / 2, deck - 0.05], [-width / 2, deck - 0.05]], long, '#74925a', matt);
  });
  b.box([long, 0.14, width - 1], [0, deck - 0.09, middle], '#4d565f', matt);
  for (const side of [1, -1]) {
    for (const z of [2, 12.2]) b.box([long, 0.02, 0.22], [0, deck + 0.05, middle + side * z], line, matt);
    for (const z of [5.4, 8.8]) for (let x = -190; x < 191; x += 10) b.box([5, 0.02, 0.18], [x, deck + 0.05, middle + side * z], line, matt);
    for (const z of [0.8, 12.9]) {
      b.box([long, 0.3, 0.08], [0, deck + 0.45, middle + side * z], '#c3cbd1', steel);
      for (let x = -190; x < 191; x += 7.6) b.box([0.12, 0.6, 0.12], [x, deck, middle + side * z], '#8d979f', matt);
    }
  }
  gantry(b, -34, middle, deck, width);
  gantry(b, 62, middle, deck, width);
  for (const [i, [x, lane, right]] of ([
    [-88, 10.5, true], [-52, 7.1, true], [-14, 10.5, true], [22, 10.5, true], [48, 3.7, true], [96, 10.5, true], [-104, -10.5, false], [-66, -7.1, false],
    [-30, -10.5, false], [8, -3.7, false], [36, -10.5, false], [78, -7.1, false], [118, -10.5, false],
  ] as [number, number, boolean][]).entries()) {
    const at: Vec = [x, deck + 0.05, middle + lane];
    if (i % 3 === 0 || i === 3 || i === 10) lorry(b, at, right ? 0 : 180, i);
    else car(b, at, right ? 0 : 180, i);
  }
  trees(b, [
    [-68, -30, 1.7], [-69, -14, 1.4], [-67, 3, 1.8], [-70, 20, 1.5], [-68, 35, 1.7], [68, -31, 1.6], [70, -12, 1.8], [68, 6, 1.4], [70, 24, 1.7], [-80, -24, 2],
    [82, -20, 2], [-84, 10, 1.9], [84, 14, 2], [-48, 58, 1.7], [-26, 61, 1.9], [-4, 57, 1.5], [40, 58, 1.8], [62, 60, 1.6], [84, 56, 1.9], [-72, 60, 1.8],
    [-60, -98, 2.4], [-30, -102, 2.6], [4, -97, 2.2], [34, -103, 2.7], [66, -98, 2.4], [96, -101, 2.6], [-94, -100, 2.6],
  ]);
}

/** A lorry on the road with its lights on. */
function lorry(b: Builder, at: Vec, turn: number, index: number): void {
  const paint = ['#e6eaed', '#d9a531', '#3d78b8', '#c9402f'][index % 4]!;
  b.place(at, { y: turn }, () => {
    b.box([9.2, 2.7, 2.4], [-1.6, 1.1, 0], blend(paint, '#ffffff', 0.4), matt);
    b.block([2, 2.7, 2.36], [4.7, 0.7, 0], paint, { gloss: 0.6 }, 0.14);
    b.box([0.06, 0.95, 2], [5.7, 2, 0], window, { gloss: 1 });
    b.box([9, 0.5, 1.2], [-0.6, 0.6, 0], dark, plastic);
    for (const x of [4.4, 1.6, -3, -4.2, -5.4]) b.rod(0.52, 2.36, [x, 0.52, 0], 'z', '#22262b', matt, 10);
    b.box([0.06, 0.2, 2], [5.72, 0.85, 0], '#f1f5f8', { gloss: 0.9, glow: '#fff1cc' });
    b.box([0.06, 0.2, 2.1], [-6.22, 0.85, 0], '#b3261e', { gloss: 0.8, glow: '#ff2a1a', glowPower: 0.8 });
    b.lightOnGround([9.5, 0], [8, 4], '#ffe2ae', 0.5);
  });
}

/** Signs over the motorway, with arrows instead of names. */
function gantry(b: Builder, x: number, z: number, deck: number, width: number): void {
  const reach = width / 2 + 0.6;
  for (const side of [-reach, 0, reach]) b.box([0.4, 7.6, 0.4], [x, deck, z + side], '#8d979f', steel);
  for (const y of [6.6, 7.4]) b.box([0.24, 0.24, reach * 2], [x, deck + y, z], '#8d979f', steel);
  for (const side of [1, -1]) {
    b.box([0.2, 3, 9.6], [x, deck + 5.8, z + side * 7], '#1660bf', { gloss: 0.4 });
    for (const face of [1, -1]) {
      const front = x + face * 0.11;
      b.box([0.02, 2.7, 9.2], [front, deck + 5.95, z + side * 7], line, matt);
      b.box([0.04, 2.5, 9], [front, deck + 6.05, z + side * 7], '#1660bf', { gloss: 0.4, glow: '#1660bf', glowPower: 0.35 });
      for (const at of [-2.9, 0, 2.9]) {
        b.box([0.06, 1.1, 0.24], [front, deck + 6.95, z + side * 7 + at], line, { glow: '#ffffff', glowPower: 0.3 });
        b.box([0.06, 0.5, 0.5], [front, deck + 6.45, z + side * 7 + at], line, { glow: '#ffffff', glowPower: 0.3 }, { x: 45 });
      }
    }
  }
}

