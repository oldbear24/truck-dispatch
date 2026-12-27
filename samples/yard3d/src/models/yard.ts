import type { Group } from 'three';
import { type BuildingKind, createBuilding, type Level, plotSize } from './buildings';
import { Builder, type Point } from './kit';
import { plastic } from './looks';
import { inFrontOf, placeLength, placeWidth, type YardPlan } from './plans';
import { bollard, lampPost, matt } from './props';
import { createFreePlot, createSite } from './site';
import { addSurroundings } from './surroundings';

export interface Plot {
  building: BuildingKind | 'free';
  level: Level;
  inWork: boolean;
}

const paint = '#f4f6f7';
const asphalt = '#5d666f';
const yellow = '#ffb81c';

/** What can really stand on a plot of this yard: too large levels shrink, and unknown buildings leave it free. */
export function fitPlot({ allowed }: YardPlan, plot: Plot): Plot {
  const most = plot.building === 'free' ? undefined : allowed[plot.building];
  if (!most) return { building: 'free', level: 1, inWork: false };
  return { ...plot, level: Math.min(plot.level, most) as Level };
}

export function createPlot(plan: YardPlan, index: number, plot: Plot): Group {
  const { building, level, inWork } = fitPlot(plan, plot);
  const model = inWork ? createSite() : building === 'free' ? createFreePlot() : createBuilding(building, level);
  moveToPlot(model, plan, index);
  model.userData.plot = index;
  return model;
}

export function moveToPlot(model: Group, plan: YardPlan, index: number): void {
  const { x, z, turn } = plan.plots[index]!;
  model.position.set(x, 0, z);
  model.rotation.y = (turn * Math.PI) / 180;
}

/** An amber frame around the plot that is open in the panel. */
export function createMarker(): Group {
  const b = new Builder();
  const [w, d] = [plotSize.width + 0.5, plotSize.depth + 0.5];
  const look = { gloss: 0.3, glow: yellow, glowPower: 0.5 };
  for (const z of [d / 2, -d / 2]) b.box([w + 0.3, 0.14, 0.3], [0, 0, z], yellow, look);
  for (const x of [w / 2, -w / 2]) b.box([0.3, 0.14, d - 0.3], [x, 0, 0], yellow, look);
  return b.build('marker');
}

/** Everything that never changes in a yard: ground, border, gate, truck places, lamps and what is around it. */
export function createYard(plan: YardPlan): Group {
  const b = new Builder();
  addSurroundings(b, plan);
  addGround(b, plan);
  addParking(b, plan);
  addBorder(b, plan);
  addGate(b, plan);
  plan.plots.forEach((plot, i) => number(b, inFrontOf(plot, plotSize.depth / 2 + 1.1), i + 1));
  for (const { x, z, turn } of plan.lamps) lampPost(b, [x, 0, z], turn);
  return b.build('yard');
}

function addGround(b: Builder, { half, lane, gate }: YardPlan): void {
  b.block([half.x * 2, 0.4, half.z * 2], [0, -0.4, 0], asphalt, matt, 0.05);
  // A seam with drains along the main lane
  b.box([half.x * 2 - 0.6, 0.03, 0.4], [0, -0.02, lane], '#6b747d', matt);
  for (let x = -Math.floor(half.x / 21) * 21; x < half.x; x += 21) b.box([1.2, 0.02, 0.5], [x, 0, lane], '#3f474f', matt);
  const quarter = (gate.to - gate.from) / 4;
  arrow(b, [gate.from + quarter, half.z - 8], 0);
  arrow(b, [gate.to - quarter, half.z - 5], 180);
}

function arrow(b: Builder, [x, z]: Point, turn: number): void {
  b.place([x, 0.004, z], { y: turn }, () => {
    b.box([0.3, 0.016, 2.6], [0, 0, 0.6], paint, matt);
    b.place([0, 0, -0.7], { x: 90 }, () => b.profile([[-0.7, 0], [0.7, 0], [0, -1.3]], 0.016, paint, matt, 0, -0.008));
  });
}

function addParking(b: Builder, { parking }: YardPlan): void {
  for (const { x, z, turn, count } of parking) {
    // Built for a row whose trucks look towards Z, so the closed end is at the front of the trucks.
    b.place([x, 0, z], { y: turn + 90 }, () => {
      const [width, end] = [placeWidth * count, placeLength / 2];
      b.box([width, 0.012, placeLength], [0, 0, 0], '#555e67', matt);
      for (let i = 0; i <= count; i++) b.box([0.18, 0.014, placeLength], [(i - count / 2) * placeWidth, 0.006, 0], paint, matt);
      b.box([width + 0.18, 0.014, 0.18], [0, 0.006, end], paint, matt);
      for (let i = 0; i < count; i++) b.block([2.6, 0.18, 0.3], [(i - (count - 1) / 2) * placeWidth, 0, end - 0.4], i % 2 ? '#ffc22e' : '#e6eaed', matt, 0.04);
    });
  }
}

const bars: Record<string, [number, number, boolean]> = {
  a: [0, -1, true], g: [0, 0, true], d: [0, 1, true], f: [-0.5, -0.5, false], b: [0.5, -0.5, false], e: [-0.5, 0.5, false], c: [0.5, 0.5, false],
};
const digits = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];

/** A number painted on the ground, always to be read from the gate side. */
function number(b: Builder, [x, z]: Point, value: number): void {
  const text = String(value);
  for (const [place, digit] of [...text].entries()) {
    const size = 0.85;
    const at = x + (place - (text.length - 1) / 2) * 1.45;
    for (const name of digits[Number(digit)]!) {
      const [dx, dz, flat] = bars[name]!;
      const [long, thin] = [0.98 * size, 0.2 * size];
      b.box([flat ? long : thin, 0.014, flat ? thin : long], [at + dx * size * 0.9, 0.006, z + dz * size], paint, matt);
    }
  }
}

function addBorder(b: Builder, { half, gate, border }: YardPlan): void {
  const [x, z] = [half.x - 0.3, half.z - 0.3];
  const runs: [Point, Point][] = [[[-x, z], [-x, -z]], [[-x, -z], [x, -z]], [[x, -z], [x, z]], [[x, z], [gate.to, z]], [[gate.from, z], [-x, z]]];
  for (const [from, to] of runs) {
    const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(dx, dz);
    b.place([from[0], 0, from[1]], { y: (-Math.atan2(dz, dx) * 180) / Math.PI }, () => (border === 'wall' ? brickWall : fence)(b, length));
  }
}

function fence(b: Builder, length: number): void {
  b.box([length, 0.4, 0.26], [length / 2, -0.05, 0], '#a9b0b4', matt);
  for (const y of [0.72, 1.72]) b.box([length, 0.09, 0.07], [length / 2, y, 0], '#3f5a52', plastic);
  const posts = Math.round(length / 3.2);
  for (let i = 0; i <= posts; i++) b.box([0.14, 1.75, 0.14], [(i * length) / posts, 0.2, 0], '#35493f', plastic);
  const rods = Math.round(length / 0.8);
  for (let i = 0; i < rods; i++) b.box([0.05, 1.1, 0.04], [((i + 0.5) * length) / rods, 0.7, 0], '#4a6b60', plastic);
}

function brickWall(b: Builder, length: number): void {
  b.box([length, 2.1, 0.3], [length / 2, -0.05, 0], '#b0644a', matt);
  b.box([length, 0.5, 0.36], [length / 2, -0.05, 0], '#8b4a38', matt);
  for (const y of [0.85, 1.35]) b.box([length, 0.05, 0.32], [length / 2, y, 0], '#c98a70', matt);
  b.box([length, 0.14, 0.5], [length / 2, 2.05, 0], '#cfc6b8', matt);
  const posts = Math.round(length / 4.6);
  for (let i = 0; i <= posts; i++) {
    b.box([0.56, 2.3, 0.56], [(i * length) / posts, -0.05, 0], '#a2573f', matt);
    b.block([0.7, 0.16, 0.7], [(i * length) / posts, 2.25, 0], '#cfc6b8', matt, 0.03);
  }
}

function addGate(b: Builder, { half, gate, border }: YardPlan): void {
  const z = half.z - 0.3;
  const brick = border === 'wall';
  for (const x of [gate.from, gate.to]) {
    b.block([0.8, 2.9, 0.8], [x, 0, z], brick ? '#a2573f' : '#e6eaed', matt, 0.06);
    b.block([0.9, 0.24, 0.9], [x, 2.9, z], brick ? '#cfc6b8' : yellow, { gloss: 0.4 }, 0.05);
    b.box([0.3, 0.3, 0.3], [x, 3.14, z], '#fff4da', { gloss: 0.6, glow: '#ffe0a3' });
    b.lamp([x, 3.4, z], 2, '#ffd48a');
    b.lightOnGround([x, z], [6, 6], '#ffc879', 0.4);
  }
  // Sliding gate, open behind the border
  const [wide, metal] = [gate.house ? 11 : 7.6, brick ? '#2f3943' : yellow];
  b.place([gate.from - wide / 2 - 0.4, 0, z - 0.55], {}, () => {
    for (const y of [0.25, 1.1, 1.95]) b.box([wide, 0.12, 0.1], [0, y, 0], metal, { gloss: 0.4 });
    for (let x = -wide / 2; x <= wide / 2 + 0.01; x += wide / 8) b.box([0.1, 1.8, 0.08], [x, 0.25, 0], metal, { gloss: 0.4 });
  });
  if (gate.house) {
    const middle = (gate.from + gate.to) / 2;
    gatehouse(b, middle, z - 4.6);
    barrier(b, middle - 1.6, z - 3.4, 180);
    barrier(b, middle + 1.6, z - 5.4, 0);
  } else {
    barrier(b, gate.to - 0.8, z - 2.6, 180);
    bollard(b, [gate.from + 0.9, 0, z - 1.6]);
  }
}

/** A raised barrier. Its bar points along X before it is turned. */
function barrier(b: Builder, x: number, z: number, turn: number): void {
  b.place([x, 0, z], { y: turn }, () => {
    b.block([0.5, 1.15, 0.5], [0, 0, 0], yellow, { gloss: 0.4 }, 0.05);
    b.place([0, 1, 0], { z: 58 }, () => {
      for (let i = 0; i < 6; i++) b.box([0.9, 0.16, 0.1], [0.6 + i * 0.9, 0, 0.3], i % 2 ? '#d8402f' : paint, { gloss: 0.4 });
    });
  });
}

function gatehouse(b: Builder, x: number, z: number): void {
  b.block([2.2, 0.2, 7.4], [x, 0, z], '#c3c9cd', matt, 0.05);
  b.block([1.9, 1, 3.2], [x, 0.2, z], '#e6eaed', matt, 0.04);
  b.box([1.8, 1.2, 3.1], [x, 1.2, z], '#2c4257', { gloss: 1, glow: '#ffb45a', glowPower: 0.7 });
  for (const dx of [-0.9, 0.9]) for (const dz of [-1.5, 0, 1.5]) b.box([0.12, 1.2, 0.12], [x + dx, 1.2, z + dz], '#e6eaed', matt);
  b.block([2.7, 0.26, 4], [x, 2.4, z], yellow, { gloss: 0.4 }, 0.06);
  b.lightOnGround([x, z], [9, 9], '#ffc879', 0.5, 0.05);
}
