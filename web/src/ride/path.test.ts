import { describe, expect, it } from 'vitest';
import type { RoutePoint } from '../api';
import { chance, createPath, placeAt, realAt, seenMore, shorter, speedAt, spotAt, step } from './path';

const hour = 3_600_000;
/** From Prague to the north: 20 km on a motorway, then a corner and 2 km to the east in a town. */
const [lon, lat] = [14.4, 50.1];
const north = 20 / 111.19;
const east = 2 / (111.19 * Math.cos(((lat + north) * Math.PI) / 180));
const drive = (20 / 85) * hour;
const route: RoutePoint[] = [[lon, lat, 0], [lon, lat + north / 2, drive / 2], [lon, lat + north, drive], [lon + east, lat + north, drive + (2 / 40) * hour]];
const path = createPath(route);

describe('the way of the truck', () => {
  it('is four times shorter on the screen, but knows the real distance', () => {
    expect(path.real[path.count - 1]! / 1000).toBeCloseTo(22, 1);
    expect(((path.count - 1) * step * shorter) / 1000).toBeCloseTo(22, 0);
  });

  it('is at the right place at the right time', () => {
    expect(realAt(path, placeAt(path, drive / 2)) / 1000).toBeCloseTo(10, 1);
    expect(placeAt(path, -5 * hour)).toBe(0);
    expect(placeAt(path, 9 * hour)).toBe(path.count - 1);
  });

  it('shows the true speed, also in metres on the screen', () => {
    expect(speedAt(path, drive / 2)).toBeCloseTo(85, 0);
    expect(speedAt(path, drive + 0.025 * hour)).toBeCloseTo(40, 0);
    // One real second is four seconds of the game.
    const metres = (placeAt(path, drive / 2 + 1000 * shorter) - placeAt(path, drive / 2)) * step;
    expect((metres * 3600) / 1000).toBeGreaterThan(83);
    expect((metres * 3600) / 1000).toBeLessThan(87);
  });

  it('brakes softly before a slower road', () => {
    const speeds = Array.from({ length: 80 }, (_, i) => speedAt(path, drive + (i - 40) * 1000));
    speeds.slice(1).forEach((v, i) => expect(Math.abs(v - speeds[i]!)).toBeLessThan(4));
    expect(speeds[0]! - speeds.at(-1)!).toBeGreaterThan(40);
  });

  it('has bends instead of corners, and never jumps', () => {
    for (let i = 1; i < path.count; i++) {
      expect(Math.hypot(path.x[i]! - path.x[i - 1]!, path.z[i]! - path.z[i - 1]!)).toBeLessThan(step * 1.05);
      expect(path.driven[i]!).toBeGreaterThanOrEqual(path.driven[i - 1]!);
      const [a, b] = [spotAt(path, i - 1), spotAt(path, i)];
      expect(a.dx * b.dx + a.dz * b.dz).toBeGreaterThan(Math.cos((35 * Math.PI) / 180));
    }
    expect(spotAt(path, 100).dz).toBeCloseTo(-1, 3); // to the north
    expect(spotAt(path, path.count - 5).dx).toBeCloseTo(1, 2);
  });
});

it('has chances that are always the same and spread out', () => {
  const all = Array.from({ length: 2000 }, (_, i) => chance(i, i * 7, 3));
  expect(chance(5, 6, 7)).toBe(chance(5, 6, 7));
  expect(all.every((v) => v >= 0 && v < 1)).toBe(true);
  expect(all.reduce((a, b) => a + b) / all.length).toBeCloseTo(0.5, 1);
});

describe('narrow bends', () => {
  /** A way of straight lines and bends: metres in reality, and degrees to the left with a radius. It begins to the north. */
  const wayOf = (kmh: number, parts: readonly (readonly [metres: number] | readonly [degrees: number, radius: number])[]): RoutePoint[] => {
    let [x, y, turn, time] = [0, 0, Math.PI / 2, 0];
    const points: RoutePoint[] = [[14, 47, 0]];
    const go = (metres: number) => {
      [x, y, time] = [x + Math.cos(turn) * metres, y + Math.sin(turn) * metres, time + (metres / kmh) * 3600];
      points.push([14 + x / (111_320 * Math.cos((47 * Math.PI) / 180)), 47 + y / 111_320, time]);
    };
    for (const [a, radius] of parts) {
      if (radius === undefined) for (let i = 0; i < a; i += 50) go(50);
      else for (let i = 0, n = Math.ceil(Math.abs(a) / 10); i < n; i++) { turn += ((a / n) * Math.PI) / 180; go((Math.abs(a / n) * Math.PI * radius) / 180); }
    }
    return points;
  };
  const most = (points: RoutePoint[]) => Math.max(...createPath(points, seenMore).moved);

  it('get room on a pass road, where both arms would lie on each other', () => {
    expect(most(wayOf(45, [[1500], [180, 12], [700], [-180, 12], [1500]]))).toBeGreaterThan(5);
  });

  it('stay as they are on a slip road, which would wind like a snake', () => {
    expect(most(wayOf(45, [[1500], [-270, 50], [1500]]))).toBe(0);
    expect(most(wayOf(85, [[1500], [-180, 45], [1500]]))).toBe(0);
  });
});
