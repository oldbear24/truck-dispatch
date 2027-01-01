import { describe, expect, it } from 'vitest';
import { climbs, cruise, flightOf, heightAt, leanOf, noseAt, rolls } from './flight';
import { placeAt, wayOf } from './way';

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

describe('a plane that does not only follow its line', () => {
  const line = wayOf([[14, 50], [16, 48]], 265_000);
  const far = ([ax, ay]: readonly number[], [bx, by]: readonly number[]) => Math.hypot((bx! - ax!) * 72_000, (by! - ay!) * 110_574);
  // It circles twice over the goal, and then has to go to Brno.
  const brno: [number, number] = [16.69, 49.15];
  const hold = placeAt(line, 253_000);
  const parts = [
    { startsAt: 0, endsAt: 1000, fromMeters: 0, toMeters: 253_000 }, { startsAt: 1000, endsAt: 85_000, fromMeters: 253_000, toMeters: 253_000 },
    { startsAt: 85_000, endsAt: 95_000, fromMeters: 253_000, toMeters: 253_000, off: { from: hold, to: brno } },
  ];
  const at = (now: number) => { const f = flightOf(parts, line, false, now); return placeAt(f.way, f.meters); };

  it('never jumps from one part to the next', () => {
    for (const edge of [1000, 85_000]) expect(far(at(edge - 1), at(edge + 1)), String(edge)).toBeLessThan(300);
    for (let t = 1000; t < 85_000; t += 200) expect(far(at(t), at(t + 200))).toBeLessThan(160);
  });
  it('circles around one point, high enough, and comes back to where it began', () => {
    const { way } = flightOf(parts, line, false, 2000);
    expect(far(way.points[0]!, way.points.at(-1)!)).toBeLessThan(1);
    const middle = [(way.points[0]![0] + way.points[24]![0]) / 2, (way.points[0]![1] + way.points[24]![1]) / 2];
    for (const p of way.points) expect(Math.abs(far(middle, p) - 3600)).toBeLessThan(120);
    expect(heightAt(way, 0)).toBe(cruise);
    // It leaves the line without a bend.
    const [a, b] = [way.points[0]!, way.points[1]!];
    const line1 = [placeAt(line, 252_000), placeAt(line, 254_000)] as const;
    const turn = Math.atan2((b[1] - a[1]) * 110_574, (b[0] - a[0]) * 72_000) - Math.atan2((line1[1][1] - line1[0][1]) * 110_574, (line1[1][0] - line1[0][0]) * 72_000);
    expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(0.12);
  });
  it('flies straight to the other airport and lands there', () => {
    const { way, meters } = flightOf(parts, line, false, 90_000);
    expect(way.inAir).toEqual([true, false]);
    expect(heightAt(way, 0)).toBe(cruise);
    expect(heightAt(way, way.meters)).toBe(0);
    expect(meters).toBeCloseTo(way.meters / 2, 3);
    expect(far(at(95_000), brno)).toBeLessThan(1);
    expect(far(at(999_000), brno)).toBeLessThan(1);
  });
  it('takes off from another airport, and follows its line as usual without all that', () => {
    const start = [{ startsAt: 0, endsAt: 100, fromMeters: 0, toMeters: 0, off: { from: brno, to: [16, 48] as [number, number] } }];
    expect(flightOf(start, line, false, 50).way.inAir).toEqual([false, false]);
    expect(flightOf(parts, line, false, 500)).toMatchObject({ way: line, meters: 126_500 });
    expect(flightOf([], line, true, 5)).toMatchObject({ way: line, meters: 0, isBack: true });
  });
  it('circles away from its line, too, lands elsewhere and stays there while it is unloaded', () => {
    const near: [number, number] = [16.62, 48.3];
    const goal: [number, number] = [16.58, 48.11];
    const flight = [
      { startsAt: 0, endsAt: 1000, fromMeters: 0, toMeters: 0, off: { from: brno, to: near } }, { startsAt: 1000, endsAt: 43_000, fromMeters: 0, toMeters: 0, off: { from: near, to: near } },
      { startsAt: 43_000, endsAt: 50_000, fromMeters: 0, toMeters: 0, off: { from: near, to: goal } }, { startsAt: 50_000, endsAt: 60_000, fromMeters: 0, toMeters: 0, off: { from: goal, to: goal } },
    ];
    const spot = (now: number) => { const f = flightOf(flight, line, false, now); return placeAt(f.way, f.meters); };
    const high = (now: number) => { const f = flightOf(flight, line, false, now); return heightAt(f.way, f.meters); };
    for (const edge of [1000, 43_000, 50_000]) expect(far(spot(edge - 1), spot(edge + 1)), String(edge)).toBeLessThan(300);
    expect(far(spot(22_000), near)).toBeGreaterThan(5000);
    expect([0, 1, 1001, 22_000, 43_001, 49_999, 55_000, 99_000].map((t) => Math.round(high(t) / cruise))).toEqual([0, 0, 1, 1, 1, 0, 0, 0]);
    expect(far(spot(99_000), goal)).toBeLessThan(1);
  });
});
