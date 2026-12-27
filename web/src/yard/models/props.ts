import type { Builder, Look, Vec } from './kit';
import { dark, plastic, steel } from './looks';

/** Small things that stand around. Fronts look along Z. */

export const warm = '#ffb45a';
export const matt: Look = { gloss: 0.12 };

export function bollard(b: Builder, [x, y, z]: Vec): void {
  b.rod(0.12, 0.95, [x, y + 0.475, z], 'y', '#ffc22e', { gloss: 0.4 }, 10);
  b.rod(0.126, 0.18, [x, y + 0.68, z], 'y', '#23292f', matt, 10);
}

export function tree(b: Builder, [x, y, z]: Vec, size: number, shade: number): void {
  const greens = ['#5f9a4c', '#74a84f', '#4c8a52', '#8bb158'];
  const colour = greens[shade % greens.length]!;
  b.rod(0.17 * size, 1.5 * size, [x, y + 0.75 * size, z], 'y', '#7a5a3f', matt, 6, 0.11 * size);
  if (shade % 3 === 2) {
    for (const [r, h, at] of [[1.35, 1.9, 1.1], [1.05, 1.7, 2.2], [0.7, 1.5, 3.2]] as const) {
      b.rod(r * size, h * size, [x, y + (at + h / 2) * size, z], 'y', colour, matt, 7, 0.05);
    }
    return;
  }
  b.ball([2.5 * size, 2.1 * size, 2.4 * size], [x, y + 2.1 * size, z], colour, matt, shade * 37);
  b.ball([1.7 * size, 1.5 * size, 1.7 * size], [x + 0.3 * size, y + 3.1 * size, z - 0.1 * size], colour, matt, shade * 61);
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
