import { describe, expect, it } from 'vitest';
import { carsAt, engineLong, metersAt, placeAt, trainLong, wagonLong, wayOf } from './way';

const parts = [{ startsAt: 100, endsAt: 200, fromMeters: 0, toMeters: 1000 }, { startsAt: 200, endsAt: 300, fromMeters: 1000, toMeters: 1000 }, { startsAt: 300, endsAt: 500, fromMeters: 1000, toMeters: 4000 }];

describe('a train on its line', () => {
  it('stands before its trip, drives, waits on the way and stands at the end', () => {
    expect([0, 100, 150, 250, 300, 400, 500, 900].map((now) => metersAt(parts, now))).toEqual([0, 0, 500, 1000, 1000, 2500, 4000, 4000]);
    expect(metersAt([], 5)).toBe(0);
  });
  it('goes down in metres on the way back', () => {
    expect(metersAt([{ startsAt: 0, endsAt: 10, fromMeters: 4000, toMeters: 0 }], 2.5)).toBe(3000);
  });
  it('is on the points of the line, with the length that the server knows', () => {
    const way = wayOf([[14, 50], [14, 51], [15, 51]], 9000);
    expect(way.along.at(-1)).toBe(9000);
    expect(placeAt(way, 0)).toEqual([14, 50]);
    expect(placeAt(way, way.along[1]!)).toEqual([14, 51]);
    expect(placeAt(way, 9000)).toEqual([15, 51]);
    expect(placeAt(way, 99_999)).toEqual([15, 51]);
    expect(placeAt(way, -5)).toEqual([14, 50]);
    expect(placeAt(way, way.along[1]! / 2)[1]).toBeCloseTo(50.5, 6);
  });
  it('has its wagons behind the locomotive in both directions, and none beyond the end of the line', () => {
    const way = { meters: 10_000 };
    const there = carsAt(way, 5000, 3, false);
    expect(there[0]).toBe(5000 - engineLong / 2);
    expect(there[1]).toBe(5000 - engineLong - wagonLong / 2);
    expect(carsAt(way, 5000, 3, true).map((m) => 10_000 - m)).toEqual(there);
    expect(Math.min(...carsAt(way, 0, 20, false))).toBeCloseTo(wagonLong / 2, 6);
    expect(Math.max(...carsAt(way, 10_000, 20, true))).toBeCloseTo(10_000 - wagonLong / 2, 6);
    expect(trainLong(20)).toBeCloseTo(343.5, 6);
  });
});
