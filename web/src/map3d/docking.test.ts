import { describe, expect, it } from 'vitest';
import { wayIn } from './docking';
import { footprints, isBerth, isLand, type SpotKind } from './footprints';
import { baysOf } from './spots';

const kinds = Object.keys(footprints).filter((kind): kind is SpotKind => !kind.startsWith('yard-') && !isBerth(kind) && !isLand(kind));
const between = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe.each(kinds)('the way to a place at %s', (kind) => {
  const foot = footprints[kind];

  it('begins at the gate and ends in the place, with the nose to the street', () => {
    for (const bay of baysOf(kind)) {
      const [start, end] = [wayIn(foot, bay, 0), wayIn(foot, bay, 1)];
      expect([start.x, start.z]).toEqual([foot.gate, foot.front + 3.5]);
      expect(end).toEqual({ ...bay, turn: -Math.PI / 2 });
      const last = wayIn(foot, bay, 0.9999);
      expect(Math.hypot(last.x - bay.x, last.z - bay.z)).toBeLessThan(0.1);
      expect(between(last.turn, end.turn)).toBeLessThan(0.05);
    }
  });

  it('never jumps, never spins, and stays on the ground of the place', () => {
    for (const bay of baysOf(kind)) {
      let before = wayIn(foot, bay, 0);
      for (let i = 1; i <= 400; i++) {
        const now = wayIn(foot, bay, i / 400);
        expect(Math.hypot(now.x - before.x, now.z - before.z)).toBeLessThan(1.2);
        expect(between(now.turn, before.turn), `${bay.x} at ${i / 400}`).toBeLessThan(0.2);
        expect(now.x).toBeGreaterThan(foot.left);
        expect(now.x).toBeLessThan(foot.right);
        expect(now.z).toBeLessThanOrEqual(foot.front + 3.5);
        before = now;
      }
    }
  });
});
