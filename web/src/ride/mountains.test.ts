import { describe, expect, it } from 'vitest';
import { addAlps } from './alps';
import { mountainsFrom, treeLineAt, upright } from './mountains';
import type { Thing } from './pieces';
import type { Area } from './tiles';

describe('mountains', () => {
  it('have forests up to where they really end', () => {
    expect(treeLineAt(47.07)).toBe(2000); // Großglockner
    expect(treeLineAt(49.18)).toBeCloseTo(1496, -1); // the Tatras
    expect(treeLineAt(50.736)).toBeCloseTo(1282, -1); // Sněžka
    for (let lat = 46; lat < 56; lat += 0.1) expect(treeLineAt(lat + 0.1)).toBeLessThanOrEqual(treeLineAt(lat));
  });

  it('are not low hills', () => {
    const between = (metres: number) => mountainsFrom(200 * upright, (200 + metres) * upright);
    expect([between(0), between(450), between(1500)]).toEqual([0, 0, 1]);
  });
});

describe('life in a valley', () => {
  /** Everything in some squares of a valley along the way, whose sides go up to this many metres. */
  const live = (high: number) => {
    const found: { thing: Thing; x: number; z: number; y: number }[] = [];
    const heightAt = (_: number, z: number) => 300 + Math.min(high, Math.max(0, Math.abs(z) - 97) * 1.4) + 0.05 * Math.abs(z);
    const meadow = { ground: 'meadow' } as Area;
    for (let column = 0; column < 12; column++) for (const row of [-1, 0]) {
      const box = [column * 150, row * 150, (column + 1) * 150, (row + 1) * 150] as const;
      addAlps({
        box: [...box], trees: 700, natural: heightAt, heightAt, groundAt: () => meadow, beside: (_, z) => z, isFree: (_, z, room) => z > 13 + room || z < -27 - room,
        add: (thing, x, z) => found.push({ thing, x, z, y: heightAt(x, z) }),
        spread: (apart, seed, see) => { for (let a = Math.floor(box[0] / apart); a <= box[2] / apart; a++) for (let b = Math.floor(box[1] / apart); b <= box[3] / apart; b++) { const [x, z] = [(a + 0.5) * apart, (b + 0.5) * apart]; if (x >= box[0] && x < box[2] && z >= box[1] && z < box[3]) see(x, z, ((a * 7 + b * 13 + seed) % 10) / 10); } },
      });
    }
    return found;
  };

  it('is there between high mountains, and not on the road or in front of the camera', () => {
    const found = live(400);
    for (const thing of ['hut', 'fence', 'cow', 'flowers', 'rock'] as const) expect(found.some((f) => f.thing === thing), thing).toBe(true);
    for (const { thing, z } of found) expect(z > 13 || z < -27, `${thing} at ${z}`).toBe(true);
  });

  it('is not there between low hills', () => {
    expect(live(60)).toEqual([]);
  });
});
