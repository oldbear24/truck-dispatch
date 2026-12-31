import { describe, expect, it } from 'vitest';
import { climbs, cruise, heightAt, leanOf, noseAt, rolls } from './flight';

const way = { meters: 290_000 };
describe('a plane on its line', () => {
  it('rolls, climbs, flies and comes down on the other runway', () => {
    expect([0, rolls, way.meters - rolls, way.meters].map((m) => heightAt(way, m))).toEqual([0, 0, 0, 0]);
    expect(heightAt(way, rolls + climbs)).toBe(cruise);
    expect(heightAt(way, 145_000)).toBe(cruise);
    expect(heightAt(way, 9000)).toBeCloseTo(heightAt(way, way.meters - 9000), 6);
    for (let m = 0; m < 20_000; m += 50) expect(heightAt(way, m + 50)).toBeGreaterThanOrEqual(heightAt(way, m));
  });
  it('has its nose up at the start and never points steeply down', () => {
    expect(noseAt(way, rolls + 6000, false)).toBeGreaterThan(0.05);
    expect(noseAt(way, way.meters - rolls - 6000, true)).toBeGreaterThan(0.05);
    expect(noseAt(way, 145_000, false)).toBe(0);
    for (let m = 0; m <= way.meters; m += 500) for (const isBack of [true, false]) expect(Math.abs(noseAt(way, m, isBack))).toBeLessThan(0.25);
    expect(noseAt(way, way.meters - rolls - 200, false)).toBe(0.05);
  });
  it('leans into a curve, but not too much', () => {
    expect(leanOf(0, 100)).toBe(0);
    expect(leanOf(0.05, 1000)).toBeCloseTo(0.26, 6);
    expect(leanOf(-3, 10)).toBe(-0.45);
  });
});
