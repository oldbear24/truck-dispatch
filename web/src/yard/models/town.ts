import type { Group } from 'three';
import type { Nature } from '../outside';
import { yard } from '../plan';
import { blend, Builder, type Vec } from './kit';
import { glass, window } from './looks';
import { leavesAround, matt, tree, warm } from './props';

/** What stands around the yard: the street in front of it, and the town on all sides. */
export function createTown(nature: Nature): Group {
  const b = new Builder();
  const { half, gate, street: { z } } = yard;
  b.rod(650, 0.2, [0, -0.2, 0], 'y', nature.grass, matt, 64);
  addStreet(b);

  terrace(b, -62, 62, (x) => ({ at: [x, -0.1, -half.z - 5.2], turn: 0 }), 0);
  terrace(b, -half.z - 2, half.z + 1, (along) => ({ at: [-half.x - 5.2, -0.1, along], turn: 90 }), 3);
  terrace(b, -half.z - 2, half.z + 1, (along) => ({ at: [half.x + 5.2, -0.1, along], turn: -90 }), 5);
  terrace(b, -62, -half.x - 6, (x) => ({ at: [x, -0.1, z + 11.5], turn: 180 }), 2);
  terrace(b, half.x + 2, 62, (x) => ({ at: [x, -0.1, z + 11.5], turn: 180 }), 4);

  // Cars park at the far side, so that the lane to the gate is free.
  for (const [i, x] of [-33, -22, -10, 27, 38].entries()) car(b, [x, -0.03, z + 2.9], 0, i);
  for (const [i, x] of [-28, -14, 16, 32].entries()) tree(b, [x, 0, z + 5.4], 0.8, i * 2 + 1, nature);
  const trees = [[-6, z + 12, 1.3], [4, z + 14, 1.5], [15, z + 12, 1.2], [-17, z + 14, 1.4], [-10, -half.z - 19, 1.8], [18, -half.z - 20, 1.7], [-46, -5, 1.6], [47, 3, 1.7]] as const;
  trees.forEach(([x, along, size], i) => tree(b, [x, -0.05, along], size, i, nature));
  if (nature.fallen) {
    trees.forEach(([x, along, size]) => leavesAround(b, [x, -0.09, along], 2.6 * size, 34, nature));
    for (const x of [-28, -14, 16, 32]) leavesAround(b, [x, 0.08, z + 5.4], 1.9, 18, nature);
    leavesAround(b, [-14, -0.02, z - 3.4], 1.2, 9, nature);
    leavesAround(b, [17, 0.08, half.z + 1.6], 1.4, 12, nature);
  }

  // Pavements, cut open at the gate
  for (const [from, to] of [[-80, gate.from - 0.7], [gate.to + 0.7, 80]] as const) {
    b.box([to - from, 0.14, 3.1], [(from + to) / 2, -0.06, half.z + 1.5], '#aeb5ba', matt);
  }
  b.box([160, 0.14, 2.6], [0, -0.06, z + 5.4], '#aeb5ba', matt);
  return b.build();
}

function addStreet(b: Builder): void {
  const { half, gate, street: { z } } = yard;
  const [line, road, width] = ['#f4f6f7', '#525b64', 8];
  b.box([600, 0.1, width], [0, -0.13, z], road, matt);
  for (const edge of [-1, 1]) b.box([600, 0.02, 0.18], [0, -0.03, z + edge * (width / 2 - 0.5)], line, matt);
  for (let x = -150; x < 151; x += 6) b.box([3, 0.02, 0.18], [x, -0.03, z], line, matt);
  for (let i = 0; i < 6; i++) b.box([0.55, 0.02, 7], [gate.to + 5 + i * 1.1, -0.02, z], line, matt);
  b.box([gate.to - gate.from + 1.4, 0.1, 3.6], [(gate.from + gate.to) / 2, -0.115, half.z + 1.5], road, matt); // the way in
}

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

const carPaints = ['#c9402f', '#3d78b8', '#e6eaed', '#4b5661', '#d9a531'];

function car(b: Builder, at: Vec, turn: number, index: number): void {
  b.place(at, { y: turn }, () => {
    b.block([4.1, 0.7, 1.75], [0, 0.3, 0], carPaints[index % carPaints.length]!, { gloss: 0.7 }, 0.14);
    b.profile([[-1.65, 0.95], [1.05, 0.95], [0.5, 1.55], [-1.3, 1.55]], 1.5, window, { gloss: 1 }, 0.05);
    b.block([1.6, 0.08, 1.42], [-0.4, 1.52, 0], carPaints[index % carPaints.length]!, { gloss: 0.7 }, 0.03);
    for (const x of [-1.25, 1.25]) b.rod(0.33, 1.8, [x, 0.33, 0], 'z', '#22262b', matt, 10);
    b.box([0.05, 0.16, 1.4], [2.04, 0.62, 0], '#f1f5f8', { gloss: 0.9 });
    b.box([0.05, 0.14, 1.4], [-2.04, 0.64, 0], '#b3261e', { gloss: 0.8 });
  });
}
