import type { Nature } from '../outside';
import type { Builder, Look, Point, Vec } from './kit';
import { dark, glass, plastic, shiny, steel, window } from './looks';

/** Small things that stand around. Fronts look along Z. */

export const warm = '#ffb45a';
export const matt: Look = { gloss: 0.12 };

export function bollard(b: Builder, [x, y, z]: Vec): void {
  b.rod(0.12, 0.95, [x, y + 0.475, z], 'y', '#ffc22e', { gloss: 0.4 }, 10);
  b.rod(0.126, 0.18, [x, y + 0.68, z], 'y', '#23292f', matt, 10);
}

const bark = '#7a5a3f';

/** Every third tree is a fir. The others blossom in spring, are colourful in autumn and bare in winter. */
export function tree(b: Builder, [x, y, z]: Vec, size: number, shade: number, nature: Nature): void {
  if (b.isRaw) return;
  const pick = (colours: readonly string[]) => colours[shade % colours.length]!;
  b.rod(0.17 * size, 1.5 * size, [x, y + 0.75 * size, z], 'y', bark, matt, 6, 0.11 * size);
  if (shade % 3 === 2) {
    for (const [r, h, at] of [[1.35, 1.9, 1.1], [1.05, 1.7, 2.2], [0.7, 1.5, 3.2]] as const) {
      b.rod(r * size, h * size, [x, y + (at + h / 2) * size, z], 'y', pick(nature.firs), matt, 7, 0.05);
    }
    return;
  }
  if (nature.isBare) return branches(b, [x, y, z], size, shade);
  const blossoms = nature.blossoms.length > 0 && shade % 3 === 1;
  const colour = blossoms ? nature.blossoms[(shade >> 1) % nature.blossoms.length]! : pick(nature.leaves);
  b.ball([2.5 * size, 2.1 * size, 2.4 * size], [x, y + 2.1 * size, z], colour, matt, shade * 37);
  b.ball([1.7 * size, 1.5 * size, 1.7 * size], [x + 0.3 * size, y + 3.1 * size, z - 0.1 * size], colour, matt, shade * 61);
}

/** A trunk that splits into some branches, each with two twigs. */
function branches(b: Builder, [x, y, z]: Vec, size: number, shade: number): void {
  const at = (r: number, turn: number, up: number): Vec => [x + Math.cos(turn) * r * size, y + up * size, z + Math.sin(turn) * r * size];
  b.bar([x, y + 1.4 * size, z], [x, y + 3.5 * size, z], 0.13 * size, bark, matt);
  for (let i = 0; i < 6; i++) {
    const turn = shade + i * 2.1;
    const from = 1.35 + i * 0.28;
    const long = 1.15 - i * 0.12;
    b.bar(at(0, turn, from), at(long, turn, from + 0.85), 0.1 * size, bark, matt);
    for (const side of [0.6, -0.6]) b.bar(at(long * 0.55, turn, from + 0.47), at(long * 1.05, turn + side, from + 1.15), 0.06 * size, bark, matt);
  }
}

/** Leaves that lie around on the ground, in all colours of the season. */
export function leavesAround(b: Builder, [x, y, z]: Vec, reach: number, count: number, nature: Nature): void {
  for (let i = 0; i < count; i++) {
    // The golden angle spreads them evenly, but not in rows.
    const [turn, r] = [i * 2.39996 + x, reach * Math.sqrt((i + 0.5) / count)];
    const size = 0.2 + 0.12 * ((i * 7) % 3);
    b.box([size, 0.02, size * 0.7], [x + Math.cos(turn) * r, y, z + Math.sin(turn) * r], nature.leaves[i % nature.leaves.length]!, matt, { y: i * 71 });
  }
}

/** A street lamp. Its arm points along Z before it is turned. Other kinds are in decor.ts. */
export function lampPost(b: Builder, at: Vec, turn: number): void {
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

// What stands at buildings

/** A window that is dark by day and warm at night. `lit` is how bright it gets. */
export function pane(b: Builder, [x, y, z]: Vec, [w, h]: Point, lit = 0.5, turn = 0): void {
  b.place([x, y, z], { y: turn }, () => {
    b.box([w + 0.18, h + 0.18, 0.08], [0, -0.09, 0], '#f3f5f6', matt);
    b.box([w, h, 0.05], [0, 0, 0.045], '#2c4257', { ...glass, glow: warm, glowPower: lit });
  });
}

export function door(b: Builder, [x, y, z]: Vec, colour: string, turn = 0): void {
  b.place([x, y, z], { y: turn }, () => {
    b.box([1.24, 2.22, 0.1], [0, 0, 0], '#f3f5f6', matt);
    b.box([1, 2.1, 0.06], [0, 0, 0.05], colour, { gloss: 0.4 });
    b.box([0.5, 0.6, 0.04], [0, 1.25, 0.075], window, { ...glass, glow: warm, glowPower: 0.5 });
    b.box([0.07, 0.2, 0.06], [0.36, 0.98, 0.1], '#cfd6db', shiny);
  });
}

/** A roller door for trucks. When open, it shows a lit hall behind it. */
export function rollerDoor(b: Builder, [x, y, z]: Vec, [w, h]: Point, colour: string, open = 0): void {
  b.place([x, y, z], {}, () => {
    b.box([w + 0.44, h + 0.24, 0.12], [0, 0, 0], '#39424c', matt);
    if (open) b.box([w, h, 0.06], [0, 0, 0.05], '#2b3138', { gloss: 0.1, glow: warm, glowPower: 0.55 });
    const bottom = h * open;
    const ribs = Math.round((h - bottom) / 0.42);
    const step = (h - bottom) / ribs;
    for (let i = 0; i < ribs; i++) b.block([w, step, 0.12], [0, bottom + i * step, 0.09], colour, { gloss: 0.4 }, 0.03);
    if (!open) for (const at of [-0.28, 0.28]) b.box([w * 0.2, 0.3, 0.05], [at * w, h * 0.55, 0.15], window, { ...glass, glow: warm, glowPower: 0.5 });
  });
}

/** A lamp on a wall, with its light on the ground in front. */
export function wallLamp(b: Builder, [x, y, z]: Vec, reach = 6): void {
  b.box([0.1, 0.1, 0.5], [x, y + 0.12, z + 0.2], dark, plastic);
  b.block([0.5, 0.14, 0.34], [x, y, z + 0.44], dark, plastic, 0.04);
  b.box([0.4, 0.04, 0.26], [x, y - 0.03, z + 0.44], '#fff6df', { gloss: 0.6, glow: '#ffe0a3' });
  b.lamp([x, y - 0.1, z + 0.75], 2, '#ffd48a');
  b.lightOnGround([x, z + 1 + reach / 3], [reach, reach], '#ffc879', 0.6, 0.12);
}

export function solarRoof(b: Builder, [x, y, z]: Vec, across: number, deep: number): void {
  for (let i = 0; i < across; i++) {
    for (let j = 0; j < deep; j++) {
      const at: Vec = [x + (i - (across - 1) / 2) * 1.35, y, z + (j - (deep - 1) / 2) * 1.5];
      b.box([1.24, 0.07, 1.1], [at[0], at[1] + 0.3, at[2]], '#dfe5ea', matt, { x: 18 });
      b.box([1.14, 0.05, 1], [at[0], at[1] + 0.34, at[2]], '#1d3f73', { gloss: 0.95, metal: 0.2 }, { x: 18 });
      b.box([1, 0.45, 0.06], [at[0], at[1], at[2] - 0.42], '#8b959d', matt);
    }
  }
}

export function roofUnit(b: Builder, [x, y, z]: Vec, size = 1): void {
  b.block([1.3 * size, 0.8 * size, 1 * size], [x, y, z], '#c9d0d5', { gloss: 0.3 }, 0.06);
  b.rod(0.34 * size, 0.08, [x, y + 0.82 * size, z], 'y', '#59646e', matt, 12);
}

export function chimney(b: Builder, [x, y, z]: Vec, height: number): void {
  b.rod(0.18, height, [x, y + height / 2, z], 'y', '#b9c2c9', shiny, 10);
  b.rod(0.28, 0.14, [x, y + height + 0.1, z], 'y', '#7d8891', steel, 10, 0.12);
}

export function pallet(b: Builder, [x, y, z]: Vec, layers: number, colour: string): void {
  if (b.isRaw) return;
  b.box([1.2, 0.14, 1], [x, y, z], '#b98b54', matt);
  for (let i = 0; i < layers; i++) b.block([1.08, 0.5, 0.9], [x, y + 0.14 + i * 0.52, z], i % 2 ? colour : '#d6a566', matt, 0.04);
}

export function tyreStack(b: Builder, [x, y, z]: Vec, count: number): void {
  if (b.isRaw) return;
  for (let i = 0; i < count; i++) {
    b.rod(0.5, 0.28, [x + (i % 2) * 0.06, y + 0.15 + i * 0.3, z], 'y', '#24282d', { gloss: 0.12 }, 14);
    b.rod(0.3, 0.29, [x + (i % 2) * 0.06, y + 0.155 + i * 0.3, z], 'y', '#0f1215', matt, 12);
  }
}

export function barrel(b: Builder, [x, y, z]: Vec, colour: string): void {
  if (b.isRaw) return;
  b.rod(0.3, 0.9, [x, y + 0.45, z], 'y', colour, { gloss: 0.5 }, 12);
  for (const h of [0.28, 0.62]) b.rod(0.32, 0.05, [x, y + h, z], 'y', '#e6eaed', { gloss: 0.4 }, 12);
}

export function forklift(b: Builder, at: Vec, turn: number): void {
  if (b.isRaw) return;
  b.place(at, { y: turn }, () => {
    b.block([1.5, 0.62, 0.95], [0, 0.28, 0], '#ff9c2a', { gloss: 0.6 }, 0.1);
    b.block([0.5, 0.36, 0.9], [-0.5, 0.86, 0], '#30373e', plastic, 0.08);
    for (const z of [0.4, -0.4]) {
      for (const x of [0.4, -0.45]) b.bar([x, 0.9, z], [x * 0.8, 1.95, z], 0.07, dark, plastic);
      for (const x of [0.5, -0.5]) b.rod(0.25, 0.2, [x, 0.25, z * 1.1], 'z', '#22262b', matt, 14);
      b.box([0.08, 2, 0.08], [0.85, 0.2, z * 0.6], '#59626b', steel);
      b.box([1, 0.05, 0.12], [1.35, 0.14, z * 0.6], '#59626b', steel);
    }
    b.block([1.1, 0.08, 1], [-0.02, 1.93, 0], '#30373e', plastic, 0.02);
  });
}
