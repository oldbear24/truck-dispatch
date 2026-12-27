import type { Nature } from '../outside';
import type { Builder, Look, Vec } from './kit';
import { dark, plastic, steel } from './looks';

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

/** A street lamp. Its arm points along Z before it is turned. */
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
