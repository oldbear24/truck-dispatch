import type { Group } from 'three';
import { type BuildingKind, createBuilding, type Level, plotSize } from './buildings';
import { Builder, type Point, type Vec } from './kit';
import { dark, plastic, steel } from './looks';
import { bollard, matt, tree } from './props';
import { createFreePlot, createSite } from './site';

export interface Plot {
  building: BuildingKind | 'free';
  level: Level;
  inWork: boolean;
}

/** The fixed plots: four at the back and two at the front, turned towards the lane between them. */
const plots: { x: number; z: number; turn: number }[] = [
  { x: -22.5, z: -14.4, turn: 0 },
  { x: -7.5, z: -14.4, turn: 0 },
  { x: 7.5, z: -14.4, turn: 0 },
  { x: 22.5, z: -14.4, turn: 0 },
  { x: 11, z: 14, turn: 180 },
  { x: 25, z: 14, turn: 180 },
];
export const plotCount = plots.length;

/** Where the player's truck stands, with the front towards the fence. */
export const parking = { x: -19, z: 13.2, turn: -90 };

const half = { x: 33, z: 22 };
const gate = { from: -5.4, to: 3 };
const paint = '#f4f6f7';
const asphalt = '#5d666f';

export function createPlot(index: number, { building, level, inWork }: Plot): Group {
  const model = inWork ? createSite() : building === 'free' ? createFreePlot() : createBuilding(building, level);
  const { x, z, turn } = plots[index]!;
  model.position.set(x, 0, z);
  model.rotation.y = (turn * Math.PI) / 180;
  model.userData.plot = index;
  return model;
}

/** An amber frame around the plot that is open in the panel. */
export function createMarker(): Group {
  const b = new Builder();
  const [w, d] = [plotSize.width + 0.5, plotSize.depth + 0.5];
  const look = { gloss: 0.3, glow: '#ffb81c', glowPower: 0.5 };
  for (const z of [d / 2, -d / 2]) b.box([w + 0.3, 0.14, 0.3], [0, 0, z], '#ffb81c', look);
  for (const x of [w / 2, -w / 2]) b.box([0.3, 0.14, d - 0.3], [x, 0, 0], '#ffb81c', look);
  return b.build('marker');
}

export function moveMarker(marker: Group, index: number): void {
  const { x, z } = plots[index]!;
  marker.position.set(x, 0, z);
}

/** Everything in the yard that never changes: ground, fence, gate, parking places, lamps and the road. */
export function createYard(): Group {
  const b = new Builder();
  addGround(b);
  addParking(b);
  addFence(b);
  addGate(b);
  plots.forEach(({ x, z }, i) => digit(b, x, z - Math.sign(z) * (plotSize.depth / 2 + 1.1), i + 1));

  for (const x of [-15, 0, 15]) lampPost(b, [x, 0, -8.1], 0);
  lampPost(b, [-31.6, 0, 2.5], 90);
  lampPost(b, [31.6, 0, 2.5], -90);
  lampPost(b, [-7.3, 0, 12], -90);
  lampPost(b, [4.1, 0, 20.6], 160);
  lampPost(b, [-7.2, 0, 24.4], 0);

  const trees: [number, number, number][] = [
    [-37, -20, 1.5], [-38, -9, 1.2], [-36.5, 2, 1.6], [-38, 13, 1.3], [-28, -26, 1.4], [-17, -27, 1.7], [-3, -26, 1.3], [9, -27, 1.6], [20, -26, 1.2],
    [31, -27, 1.7], [38, -18, 1.4], [37, -5, 1.6], [38.5, 7, 1.2], [37, 17, 1.5], [-46, -22, 1.9], [46, -24, 1.8], [-48, 4, 1.7], [49, 8, 1.8], [-30, 42, 1.6],
    [-14, 44, 1.4], [12, 43, 1.7], [30, 42, 1.4], [44, 40, 1.6], [-46, 41, 1.5], [-10, -36, 1.8], [24, -37, 1.7],
  ];
  trees.forEach(([x, z, size], i) => tree(b, [x, -0.05, z], size, i));
  return b.build('yard');
}

function addGround(b: Builder): void {
  b.rod(250, 0.2, [0, -0.2, 0], 'y', '#7a9858', matt, 48);
  b.block([half.x * 2, 0.4, half.z * 2], [0, -0.4, 0], asphalt, matt, 0.05);
  b.box([half.x * 2 - 0.6, 0.03, 0.4], [0, -0.02, 0], '#6b747d', matt);
  // Road outside, with the way in
  b.box([240, 0.1, 9], [0, -0.13, 31], '#525b64', matt);
  for (const z of [27, 35]) b.box([240, 0.02, 0.18], [0, -0.03, z], paint, matt);
  for (let x = -114; x < 116; x += 6) b.box([3, 0.02, 0.18], [x, -0.03, 31], paint, matt);
  b.box([gate.to - gate.from + 1.4, 0.1, 6], [(gate.from + gate.to) / 2, -0.115, 24.4], '#525b64', matt);
  // Drains and arrows in the lane
  for (const x of [-21, 0, 21]) b.box([1.2, 0.02, 0.5], [x, 0, 0], '#3f474f', matt);
  arrow(b, [-3.2, 14], 0);
  arrow(b, [0.8, 17], 180);
}

function arrow(b: Builder, [x, z]: Point, turn: number): void {
  b.place([x, 0.004, z], { y: turn }, () => {
    b.box([0.3, 0.016, 2.6], [0, 0, 0.6], paint, matt);
    b.place([0, 0, -0.7], { x: 90 }, () => b.profile([[-0.7, 0], [0.7, 0], [0, -1.3]], 0.016, paint, matt, 0, -0.008));
  });
}

function addParking(b: Builder): void {
  const [near, far, width] = [6.6, 20.2, 4.2];
  b.box([width * 5, 0.012, far - near], [parking.x, 0, (near + far) / 2], '#555e67', matt);
  for (let i = 0; i <= 5; i++) b.box([0.18, 0.014, far - near], [parking.x + (i - 2.5) * width, 0.006, (near + far) / 2], paint, matt);
  b.box([width * 5 + 0.18, 0.014, 0.18], [parking.x, 0.006, far], paint, matt);
  for (let i = 0; i < 5; i++) {
    const x = parking.x + (i - 2) * width;
    b.block([2.6, 0.18, 0.3], [x, 0, far - 0.5], i % 2 ? '#ffc22e' : '#e6eaed', matt, 0.04);
  }
}

const bars: Record<string, [number, number, boolean]> = {
  a: [0, -1, true], g: [0, 0, true], d: [0, 1, true], f: [-0.5, -0.5, false], b: [0.5, -0.5, false], e: [-0.5, 0.5, false], c: [0.5, 0.5, false],
};
const digits = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];

/** A number painted on the ground. */
function digit(b: Builder, x: number, z: number, value: number): void {
  const size = 0.85;
  for (const name of digits[value]!) {
    const [dx, dz, flat] = bars[name]!;
    const [long, thin] = [0.98 * size, 0.2 * size];
    b.box([flat ? long : thin, 0.014, flat ? thin : long], [x + dx * size * 0.9, 0.006, z + dz * size], paint, matt);
  }
}

function addFence(b: Builder): void {
  const run = (from: Point, to: Point) => {
    const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(dx, dz);
    b.place([from[0], 0, from[1]], { y: (-Math.atan2(dz, dx) * 180) / Math.PI }, () => {
      b.box([length, 0.4, 0.26], [length / 2, -0.05, 0], '#a9b0b4', matt);
      for (const y of [0.72, 1.72]) b.box([length, 0.09, 0.07], [length / 2, y, 0], '#3f5a52', plastic);
      const count = Math.round(length / 3.2);
      for (let i = 0; i <= count; i++) b.box([0.14, 1.75, 0.14], [(i * length) / count, 0.2, 0], '#35493f', plastic);
      const bars = Math.round(length / 0.64);
      for (let i = 0; i < bars; i++) b.box([0.05, 1.1, 0.04], [((i + 0.5) * length) / bars, 0.7, 0], '#4a6b60', plastic);
    });
  };
  const [x, z] = [half.x - 0.3, half.z - 0.3];
  run([-x, z], [-x, -z]);
  run([-x, -z], [x, -z]);
  run([x, -z], [x, z]);
  run([x, z], [gate.to, z]);
  run([gate.from, z], [-x, z]);
}

function addGate(b: Builder): void {
  const z = half.z - 0.3;
  for (const x of [gate.from, gate.to]) {
    b.block([0.7, 2.9, 0.7], [x, 0, z], '#e6eaed', matt, 0.06);
    b.block([0.8, 0.24, 0.8], [x, 2.9, z], '#ffb81c', { gloss: 0.4 }, 0.05);
    b.box([0.3, 0.3, 0.3], [x, 3.14, z], '#fff4da', { gloss: 0.6, glow: '#ffe0a3' });
    b.lamp([x, 3.4, z], 2, '#ffd48a');
    b.lightOnGround([x, z], [6, 6], '#ffc879', 0.4);
  }
  // Sliding gate, open behind the fence
  b.place([gate.from - 4.4, 0, z - 0.5], {}, () => {
    for (const y of [0.25, 1.1, 1.95]) b.box([8, 0.12, 0.1], [0, y, 0], '#ffb81c', { gloss: 0.4 });
    for (let x = -4; x <= 4; x += 1) b.box([0.1, 1.8, 0.08], [x, 0.25, 0], '#ffb81c', { gloss: 0.4 });
  });
  // Barrier with a small gatehouse
  b.block([0.5, 1.15, 0.5], [gate.to - 0.8, 0, z - 2.6], '#ffb81c', { gloss: 0.4 }, 0.05);
  b.place([gate.to - 0.8, 1, z - 2.6], { z: -58 }, () => {
    for (let i = 0; i < 7; i++) b.box([0.9, 0.16, 0.1], [-0.6 - i * 0.9, 0, 0.3], i % 2 ? '#d8402f' : '#f4f6f7', { gloss: 0.4 });
  });
  bollard(b, [gate.from + 0.9, 0, z - 1.6]);
}

/** A street lamp. Its arm points along Z before it is turned. */
function lampPost(b: Builder, at: Vec, turn: number): void {
  b.place(at, { y: turn }, () => {
    b.rod(0.24, 0.5, [0, 0.25, 0], 'y', '#8d979f', matt, 8);
    b.rod(0.1, 7.6, [0, 3.8, 0], 'y', '#77828b', steel, 8, 0.07);
    b.bar([0, 7.5, 0], [0, 7.8, 1.7], 0.11, '#77828b', steel);
    b.block([0.46, 0.18, 1.2], [0, 7.74, 1.9], dark, plastic, 0.05);
    b.box([0.34, 0.05, 1], [0, 7.7, 1.9], '#fff6df', { gloss: 0.6, glow: '#ffe3ad' });
    b.lamp([0, 7.6, 1.9], 4.6, '#ffd48a');
    b.lightOnGround([0, 3.4], [17, 17], '#ffc879', 0.55);
  });
}

/** A place beside the road for looking at one truck. */
export function createLayby(): Group {
  const b = new Builder();
  b.rod(250, 0.2, [0, -0.3, 0], 'y', '#7a9858', matt, 48);
  b.rod(11.4, 0.5, [0, -0.36, 0], 'y', '#c3c9cd', matt, 40);
  b.rod(11, 0.5, [0, -0.25, 0], 'y', asphalt, matt, 40);
  for (const z of [2.1, -2.1]) b.box([14.4, 0.014, 0.16], [0, 0.002, z], paint, matt);
  b.box([0.16, 0.014, 4.36], [-7.2, 0.002, 0], paint, matt);
  lampPost(b, [-4.5, 0, -8.2], 0);
  lampPost(b, [6.8, 0, -6.8], -25);
  const trees: [number, number, number][] = [
    [-27, -19, 2], [-14, -30, 2.4], [2, -32, 2], [16, -29, 2.3], [31, -13, 1.9], [-33, -4, 2.1], [-34, -30, 2.7], [30, -34, 2.6], [-29, 19, 2], [30, 14, 1.8],
    [-5, -44, 2.8], [13, -46, 2.6], [-20, 33, 2.3], [38, 4, 2.4], [4, 34, 2.1], [-46, 8, 2.6], [47, -16, 2.7], [21, 31, 2.2],
  ];
  trees.forEach(([x, z, size], i) => tree(b, [x, -0.1, z], size, i));
  for (const [i, [x, z]] of ([[-13.5, -4], [-12.8, 5.2], [13.2, -6.2], [12.8, 6], [1, -13.6]] as const).entries()) {
    b.ball([2, 1.5, 1.7], [x, 0.2, z], i % 2 ? '#74a84f' : '#5f9a4c', matt, i * 50);
  }
  return b.build('layby');
}
