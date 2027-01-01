import { describe, expect, it } from 'vitest';
import type { LngLat } from '../map/style';
import { berthsOf } from './berths';

describe('the terminals and quays of the lines', () => {
  const points: LngLat[] = [[14, 50], [14.1, 50], [14.2, 50]];
  it('are at both ends, and each looks along its own end of the line', () => {
    const [first, last, ...rest] = berthsOf([{ id: 'rail', kind: 'train', points, meters: 14_300 }]);
    expect(rest).toEqual([]);
    expect([first!.kind, first!.id, last!.id]).toEqual(['terminal', 'berth rail 0', 'berth rail 1']);
    expect(first!.at[0]).toBeCloseTo(14);
    expect(last!.at[0]).toBeCloseTo(14.2);
    expect(first!.along!.at(-1)![0]).toBeGreaterThan(14.005);
    expect(last!.along!.at(-1)![0]).toBeLessThan(14.195);
  });
  it('are quays for boats, and nothing for planes', () => {
    expect(berthsOf([{ id: 'river', kind: 'boat', points, meters: 14_300 }, { id: 'air', kind: 'plane', points, meters: 14_300 }]).map((b) => b.kind)).toEqual(['quay', 'quay']);
  });
});

describe('the tile of a place', () => {
  it('is the one with most of its rails, also when its stop lies exactly on a border', async () => {
    // The worker talks to its page as soon as it is there.
    (globalThis as { self?: unknown }).self ??= globalThis;
    const { homeTile } = await import('../map3d/worker');
    const border = (2163 / 4096) * 360 - 180;
    const at: LngLat = [border, 53.51];
    const along: LngLat[] = [at, [border + 0.001, 53.51], [border + 0.002, 53.51]];
    expect(homeTile(at, along)[0]).toBe(2163);
    expect(homeTile(at, along.map(([x, y]) => [2 * border - x - 1e-9, y] as LngLat))[0]).toBe(2162);
    expect(homeTile([14.5, 50.1])).toEqual([2212, 1387]);
  });
});
