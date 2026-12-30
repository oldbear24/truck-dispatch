import type { Group } from 'three';
import type { Nature } from '../outside';
import { beds, placeSize, plotSize, type Row, yard, type YardPlan } from '../plan';
import { type YardLook } from '../decor/catalogue';
import { lookOf } from '../decor/rules';
import { addChristmas } from './christmas';
import { addDecor, type Company, createSignText, dogVilla, gates, lampKinds, walls } from './decor';
import { Builder, type Point } from './kit';
import { bollard, lampPost, leavesAround, matt } from './props';

const paint = '#f4f6f7';
const { gate, front, right } = yard;

/** What makes one yard different from another of the same size. */
export interface Dress {
  look: YardLook;
  company: Company;
  /** The dog and his kennel are only in the first yard. */
  isHome: boolean;
  /** While the yard grows, a part of its left wall is gone after some time. */
  isOpen: boolean;
  isChristmas: boolean;
}
export const plainDress: Dress = { look: {}, company: { name: '', colours: ['#ffb81c', '#f4f6f7'] }, isHome: true, isOpen: false, isChristmas: false };

/** The yard inside its wall. What stands on its plots is a model of its own. */
export function createYard(plan: YardPlan, nature: Nature, dress: Dress = plainDress): Group {
  const { company, isHome, isOpen, isChristmas } = dress;
  const look = lookOf(dress.look, plan.size, isHome);
  const b = new Builder();
  addGround(b, plan);
  for (const row of plan.rows) addParking(b, row);
  plan.plots.forEach(({ x, z, turn }, i) => b.place([x, 0, z], { y: turn }, () => b.place([0, 0, plotSize.depth / 2 + 1.1], { y: -turn }, () => number(b, i + 1))));
  addWall(b, plan, walls[look.wall!]!, nature, isOpen);
  addGate(b, gates[look.gate!]);
  if (isHome) {
    if (look.kennel === 'kennel-villa') dogVilla(b);
    else addKennel(b);
    addBlanket(b);
  }
  const lamp = lampKinds[look.lamps!];
  for (const { x, z, turn } of plan.lamps) {
    if (lamp) b.place([x, 0, z], { y: turn }, () => lamp(b));
    else lampPost(b, [x, 0, z], turn);
  }
  addDecor(b, plan, look, nature, company);
  if (nature.fallen) addLeaves(b, plan, nature);
  if (isChristmas) addChristmas(b, plan);
  const yard = b.build();
  const text = createSignText(look, company);
  if (text) yard.add(text);
  return yard;
}

/** Where the left wall opens for the new land, along Z. */
export const opening = { from: -9, to: 0 };

/** The wind has blown the leaves into the corners. */
function addLeaves(b: Builder, { left, back }: YardPlan, nature: Nature): void {
  for (const [x, z, reach, count] of [[left + 2, back + 2, 1.4, 26], [right - 1, back + 9, 0.9, 16], [7.5, back + 3, 1, 18], [-7.5, back + 7, 0.9, 16], [22, 3, 1.3, 18], [left + 1.6, 1, 1, 12], [11, 14.8, 1.3, 18], [3, -6, 5, 16]] as const) {
    leavesAround(b, [x, 0.004, z], reach, count, nature);
  }
}

function addGround(b: Builder, { left, back }: YardPlan): void {
  const [middle, wide] = [(left + right) / 2, right - left];
  b.block([wide, 0.4, front - back], [middle, -0.4, (front + back) / 2], '#5d666f', matt, 0.05);
  // Seams with drains across the yard
  for (const z of back < -40 ? [-1.6, -31] : [-1.6]) {
    b.box([wide - 0.6, 0.03, 0.4], [middle, -0.02, z], '#6b747d', matt);
    for (let x = 21; x > left; x -= 21) b.box([1.2, 0.02, 0.5], [x, 0, z], '#3f474f', matt);
  }
  // Trucks drive on the right.
  const quarter = (gate.to - gate.from) / 4;
  arrow(b, [gate.to - quarter, front - 8], 0);
  arrow(b, [gate.from + quarter, front - 5], 180);
}

function arrow(b: Builder, [x, z]: Point, turn: number): void {
  b.place([x, 0.004, z], { y: turn }, () => {
    b.box([0.3, 0.016, 2.6], [0, 0, 0.6], paint, matt);
    b.place([0, 0, -0.7], { x: 90 }, () => b.profile([[-0.7, 0], [0.7, 0], [0, -1.3]], 0.016, paint, matt, 0, -0.008));
  });
}

const bars: Record<string, readonly [x: number, z: number, isFlat: boolean]> = {
  a: [0, -1, true], g: [0, 0, true], d: [0, 1, true], f: [-0.5, -0.5, false], b: [0.5, -0.5, false], e: [-0.5, 0.5, false], c: [0.5, 0.5, false],
};
const digits = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];

/** The number of a plot, painted on the ground in front of it. One reads it from where the camera is, on the side of the street. */
function number(b: Builder, value: number): void {
  const text = [...String(value)];
  text.forEach((digit, i) => {
    for (const name of digits[Number(digit)]!) {
      const [x, z, isFlat] = bars[name]!;
      b.box([isFlat ? 0.83 : 0.17, 0.014, isFlat ? 0.17 : 0.83], [(i - (text.length - 1) / 2) * 1.45 + x * 0.77, 0.006, z * 0.85], paint, matt);
    }
  });
}

/** A row of places. Their closed end is at the front of the vehicles, towards the street. That of the trailers is behind them. */
function addParking(b: Builder, { kind, x, z, count }: Row): void {
  const { width, length } = placeSize[kind];
  const [stop, low] = kind === 'van' ? [1.7, 0.14] : [2.6, 0.18];
  b.place([x, 0, z], { y: kind === 'trailer' ? 180 : 0 }, () => {
    b.box([width * count, 0.012, length], [0, 0, 0], '#555e67', matt);
    for (let i = 0; i <= count; i++) b.box([0.18, 0.014, length], [(i - count / 2) * width, 0.006, 0], paint, matt);
    b.box([width * count + 0.18, 0.014, 0.18], [0, 0.006, length / 2], paint, matt);
    for (let i = 0; i < count; i++) b.block([stop, low, 0.3], [(i - (count - 1) / 2) * width, 0, length / 2 - 0.4], i % 2 ? '#ffc22e' : '#e6eaed', matt, 0.04);
  });
}

/** The kennel, with its door towards the street and room for the dog behind it. */
function addKennel(b: Builder): void {
  const { x, z, turn } = beds.kennel;
  const [wide, high, back, front, wood] = [1.5, 1.14, -1.2, 0.62, '#a8713d'];
  const deep = front - back;
  b.place([x, 0, z], { y: turn }, () => {
    b.box([deep, 0.05, wide], [(front + back) / 2, 0, 0], '#5b3f27', { ...matt, isDry: true });
    for (const side of [1, -1]) b.box([deep, high, 0.08], [(front + back) / 2, 0, (side * wide) / 2], wood, matt);
    b.box([0.08, high, wide], [back, 0, 0], '#4a3220', matt);
    for (const side of [1, -1]) b.box([0.08, high, 0.2], [front, 0, side * 0.65], '#c08a52', matt);
    b.place([(front + back) / 2 + 0.05, high, 0], { y: 90 }, () => {
      b.profile([[-0.78, -0.04], [0.78, -0.04], [0, 0.56]], deep, wood, matt);
      for (const side of [1, -1]) b.box([1.1, 0.09, deep + 0.36], [side * 0.45, 0.22, 0], '#b8402f', { gloss: 0.25 }, { z: side * -36 });
    });
    // His own small lamp, and a bowl
    b.box([0.16, 0.18, 0.16], [front + 0.16, high + 0.12, 0], '#fff4da', { gloss: 0.6, glow: '#ffe0a3' });
    b.lamp([front + 0.3, high + 0.2, 0], 1.3, '#ffd48a');
    b.lightOnGround([front + 0.9, 0], [3.6, 3.2], '#ffc879', 0.55);
    b.rod(0.2, 0.12, [front + 0.35, 0.06, 1.1], 'y', '#3d78b8', { gloss: 0.5 }, 12, 0.16);
  });
}

function addBlanket(b: Builder): void {
  const { x, z, turn } = beds.blanket;
  b.place([x + 0.1, 0, z + 0.1], { y: turn + 5 }, () => {
    b.box([2.5, 0.05, 1.5], [0, 0, 0], '#35608f', { ...matt, isDry: true });
    for (const at of [-1.05, -0.85, 0.85, 1.05]) b.box([0.09, 0.056, 1.5], [at, 0, 0], '#f1e6cf', { ...matt, isDry: true });
  });
}

function addWall(b: Builder, plan: YardPlan, wall: NonNullable<(typeof walls)['wall-brick']>, nature: Nature, isOpen: boolean): void {
  const [left, x, back, z] = [plan.left + 0.3, right - 0.3, plan.back + 0.3, front - 0.3];
  const onLeft: [Point, Point][] = isOpen ? [[[left, z], [left, opening.to]], [[left, opening.from], [left, back]]] : [[[left, z], [left, back]]];
  const runs: [Point, Point][] = [...onLeft, [[left, back], [x, back]], [[x, back], [x, z]], [[x, z], [gate.to, z]], [[gate.from, z], [left, z]]];
  for (const [from, to] of runs) {
    const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
    b.place([from[0], 0, from[1]], { y: (-Math.atan2(dz, dx) * 180) / Math.PI }, () => wall(b, Math.hypot(dx, dz), nature));
  }
}

function addGate(b: Builder, other: ((b: Builder) => void) | undefined): void {
  const z = front - 0.3;
  if (other) other(b);
  else for (const x of [gate.from, gate.to]) {
    b.block([0.8, 2.9, 0.8], [x, 0, z], '#a2573f', matt, 0.06);
    b.block([0.9, 0.24, 0.9], [x, 2.9, z], '#cfc6b8', { gloss: 0.4 }, 0.05);
    b.box([0.3, 0.3, 0.3], [x, 3.14, z], '#fff4da', { gloss: 0.6, glow: '#ffe0a3' });
    b.lamp([x, 3.4, z], 2, '#ffd48a');
    b.lightOnGround([x, z], [6, 6], '#ffc879', 0.4);
  }
  // Sliding gate, open behind the wall
  const [wide, metal] = [7.6, '#2f3943'];
  b.place([gate.from - wide / 2 - 0.4, 0, z - 0.55], {}, () => {
    for (const y of [0.25, 1.1, 1.95]) b.box([wide, 0.12, 0.1], [0, y, 0], metal, { gloss: 0.4 });
    for (let x = -wide / 2; x <= wide / 2 + 0.01; x += wide / 8) b.box([0.1, 1.8, 0.08], [x, 0.25, 0], metal, { gloss: 0.4 });
  });
  barrier(b, [gate.to - 0.8, z - 2.6]);
  bollard(b, [gate.from + 0.9, 0, z - 1.6]);
}

/** A raised barrier, with its bar towards the other side of the gate. */
function barrier(b: Builder, [x, z]: Point): void {
  b.place([x, 0, z], { y: 180 }, () => {
    b.block([0.5, 1.15, 0.5], [0, 0, 0], '#ffb81c', { gloss: 0.4 }, 0.05);
    b.place([0, 1, 0], { z: 58 }, () => {
      for (let i = 0; i < 6; i++) b.box([0.9, 0.16, 0.1], [0.6 + i * 0.9, 0, 0.3], i % 2 ? '#d8402f' : paint, { gloss: 0.4 });
    });
  });
}
