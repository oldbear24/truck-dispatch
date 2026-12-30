import { describe, expect, it } from 'vitest';
import type { RoutePoint } from '../api';
import { clip, free } from './land';
import { Maker } from './maker';
import { createPath, step } from './path';
import { besideWay, each, Near, tones } from './pieces';
import { pieceLength, Road } from './road';
import { hasSign, rowsAt, type Stage, stagesOf } from './signs';
import { type Area, boxOf, type Ground, isInside, type Land, type Line, type LineKind, namesOf, type Points, thin } from './tiles';
import { carsAt, nationOf, nations } from './traffic';

/** 44 km straight to the north on a motorway, which are 11 km on the screen. */
const hour = 3_600_000;
const route: RoutePoint[] = [[14.4, 50.1, 0], [14.4, 50.3, 0.25 * hour], [14.4, 50.5, 0.5 * hour]];
const path = createPath(route);
/** A place beside a sample of the way: metres to the right and back. */
const at = (sample: number, right: number, back = 0): [number, number] => [path.x[sample]! + right, path.z[sample]! + back];

const area = (ground: Ground, ring: Points): Area => ({ ground, rings: [ring], box: boxOf(ring), shade: 0.5 });
const line = (kind: LineKind, points: Points, more: Partial<Line> = {}): Line => ({ kind, points, box: boxOf(points), isBridge: false, isTunnel: false, ...more });
const square = (sample: number, left: number, right: number, long: number) => [...at(sample, left, -long), ...at(sample, right, -long), ...at(sample, right, long), ...at(sample, left, long)];

const middle = 1200;
const land: Land = {
  areas: [area('field', square(middle, -900, 900, 900)), area('forest', square(middle, -300, 300, 150)), area('water', square(middle + 200, -400, 400, 12))],
  lines: [
    line('motorway', [...at(0, 0), ...at(path.count - 1, 0)], { ref: 'D8', country: 'CZ' }),
    line('road', [...at(middle - 100, -400), ...at(middle - 100, 400)], { isBridge: true }),
    line('road', [...at(middle - 150, -400), ...at(middle - 150, 400)]),
  ],
  towns: [],
};
const stages: Stage[] = [{ name: 'Ústí nad Labem', at: 1500 }, { name: 'Dresden', at: path.count - 1 }];
const road = new Road(path, stages, () => [land]);

describe('the land', () => {
  it('is cut off at the edge of a square', () => {
    const ring = clip([-5, -5, 5, -5, 5, 5, -5, 5], [0, 0, 10, 10]);
    expect(boxOf(ring)).toEqual([0, 0, 5, 5]);
    expect(clip([20, 20, 30, 20, 30, 30], [0, 0, 10, 10])).toEqual([]);
  });

  it('loses only points that nobody would miss', () => {
    expect(thin([0, 0, 5, 0.1, 10, 0], 0.5)).toEqual([0, 0, 10, 0]);
    expect(thin([0, 0, 5, 3, 10, 0], 0.5)).toHaveLength(6);
    expect(thin([0, 0, 5, 0.1, 10, 0, 10, 10, 0, 10, 0, 0], 0.5).length).toBeGreaterThanOrEqual(10); // a ring stays a ring
  });

  it('knows what is inside, also with a hole', () => {
    const rings = [[0, 0, 10, 0, 10, 10, 0, 10], [4, 4, 6, 4, 6, 6, 4, 6]];
    expect([isInside(rings, 2, 2), isInside(rings, 5, 5), isInside(rings, 12, 5)]).toEqual([true, false, false]);
  });

  it('reads the number and the country of a road', () => {
    expect(namesOf({ ref: 'D8', network: 'e-road', network_1: 'CZ:national' })).toEqual({ ref: 'D8', country: 'CZ' });
    expect(namesOf({ ref: 'Ring 3;B 433', network_1: 'DE:national' })).toEqual({ ref: 'B 433', country: 'DE' });
    expect(namesOf({ ref: 'A 17', network: 'BAB' })).toEqual({ ref: 'A 17', country: 'DE' });
    expect(namesOf({ ref: 'A10', network: 'e-road', network_1: 'AT:A-road' })).toEqual({ ref: 'A10', country: 'AT' });
    expect(namesOf({ ref: 'S 35', network: 'AT:S-road' })).toEqual({ ref: 'S 35', country: 'AT' });
    expect(namesOf({ name: 'Village street' })).toEqual({});
  });

  it('has sound pieces, and leaves room for the road and the camera', async () => {
    const maker = new Maker(path, stages, [], async () => land);
    const size = path.frame.size / 8;
    const near = new Near(path);
    const [column, row] = [Math.floor(path.x[middle]! / size), Math.floor(path.z[middle]! / size)];
    let trees = 0;
    for (const [a, b] of [[column, row], [column - 1, row], [column, row + 1]] as const) {
      const { x, z, mesh, things } = await maker.square(a, b);
      expect(mesh.position.every(Number.isFinite)).toBe(true);
      expect(mesh.tone.every((t) => t < tones.length)).toBe(true);
      expect(mesh.index.every((i) => i < mesh.tone.length)).toBe(true);
      expect(mesh.position.every((v, i) => i % 3 === 1 || (v > -0.01 && v < size + 0.01) || Math.abs(v) < size + 12)).toBe(true);
      // All faces look up.
      for (let i = 0; i < mesh.index.length; i += 3) {
        const [p, q, r] = [0, 1, 2].map((k) => mesh.index[i + k]! * 3) as [number, number, number];
        const [ux, uz, vx, vz] = [mesh.position[q]! - mesh.position[p]!, mesh.position[q + 2]! - mesh.position[p + 2]!, mesh.position[r]! - mesh.position[p]!, mesh.position[r + 2]! - mesh.position[p + 2]!];
        expect(uz * vx - ux * vz).toBeGreaterThan(-0.05);
      }
      for (const list of [things.fir, things.leafy]) {
        for (let i = 0; i < (list?.length ?? 0); i += each) {
          const [px, pz] = [x + list![i]!, z + list![i + 2]!];
          const beside = besideWay(path, near.within([px, pz, px, pz], 200), px, pz);
          expect(beside > free.right || beside < -free.left).toBe(true);
          trees++;
        }
      }
    }
    expect(trees).toBeGreaterThan(100);
  });

  it('is empty where the map cannot be loaded, but still there', async () => {
    const maker = new Maker(path, stages, [], () => Promise.reject(new Error('offline')));
    expect((await maker.square(0, 0)).mesh.index).toHaveLength(0);
    expect((await maker.piece(3)).mesh.index.length).toBeGreaterThan(100);
  });
});

describe('the road', () => {
  it('is what the map says', () => {
    const { kind, ref, country, heights } = road.create(10);
    expect([kind, ref, country]).toEqual(['motorway', 'D8', 'CZ']);
    expect(Math.max(...heights)).toBe(0);
  });

  it('rises softly to a bridge above water', () => {
    const heights = Array.from({ length: 80 }, (_, i) => road.heightAt(middle + 160 + i));
    expect(heights[0]).toBe(0);
    expect(Math.max(...heights)).toBeGreaterThan(4);
    heights.slice(1).forEach((h, i) => expect(Math.abs(h - heights[i]!) / step).toBeLessThan(0.08));
    expect(road.isBridge(middle + 200)).toBe(true);
    expect(road.isBridge(middle + 190)).toBe(false);
  });

  it('goes on at the same height in the next piece', () => {
    const first = Math.floor((middle + 180) / pieceLength);
    const [a, b] = [road.create(first), road.create(first + 1)];
    expect(a.heights.at(-1)).toBeCloseTo(b.heights[0]!, 5);
    expect(a.from + pieceLength).toBe(b.from);
  });

  it('goes under the bridges of other roads only, with room for a truck', async () => {
    const maker = new Maker(path, stages, [], async () => land);
    const piece = Math.floor((middle - 100) / pieceLength);
    await maker.piece(piece);
    const parts = maker.surfacesOf(piece).filter(({ way, at }) => Math.abs(way.sample[at]! - (middle - 100)) < 2 && Math.abs(way.side[at]!) < 8);
    expect(parts.length).toBeGreaterThan(1);
    for (const { from, to } of parts) expect(Math.min(from, to) - road.heightAt(middle - 100)).toBeGreaterThan(5);
    const below = Math.floor((middle - 150) / pieceLength);
    await maker.piece(below);
    for (const { from, way, at } of maker.surfacesOf(below)) if (Math.abs(way.sample[at]! - (middle - 150)) < 2) expect(from).toBeLessThan(0.1);
  });

  it('stays light', () => {
    for (const piece of [10, Math.floor((middle - 100) / pieceLength), Math.floor((middle + 200) / pieceLength)]) expect(road.create(piece).mesh.index.length / 3).toBeLessThan(1000);
  });
});

describe('the signs', () => {
  it('stand every five kilometres and tell the real distance', () => {
    const signs = Array.from({ length: road.pieces }, (_, i) => road.create(i).signs).flat();
    expect(signs).toHaveLength(8);
    const [first] = signs;
    expect(first).toMatchObject({ kind: 'distances', country: 'CZ', isMotorway: true, ref: 'D8' });
    expect(path.real[first!.at]! / 1000).toBeCloseTo(5, 1);
    expect(first!.rows).toEqual([{ name: 'Ústí nad Labem', km: Math.round((path.real[1500]! - path.real[first!.at]!) / 1000) }, { name: 'Dresden', km: 40 }]);
    expect(hasSign(path, first!.at + 1)).toBe(false);
  });

  it('name cities beside the road, but not the first one and none that is behind', () => {
    const found = stagesOf(path, [{ name: 'Prague', lon: 14.42, lat: 50.08 }, { name: 'Middle', lon: 14.45, lat: 50.3 }, { name: 'Far', lon: 15.2, lat: 50.3 }, { name: 'End', lon: 14.4, lat: 50.5 }]);
    expect(found.map((s) => s.name)).toEqual(['Middle', 'End']);
    expect(rowsAt(path, found, found[0]!.at + 10).map((r) => r.name)).toEqual(['End']);
  });
});

describe('other cars', () => {
  it('keep to their lanes and move without jumps', () => {
    let before = carsAt(500, 100, () => 'motorway');
    expect(before.length).toBe(9);
    for (let i = 1; i < 60; i++) {
      const now = carsAt(500 + (i / 30) * 5.9, 100 + i / 30, () => 'motorway');
      now.forEach((car, k) => {
        const moved = Math.abs(car.ahead - before[k]!.ahead);
        expect(moved < 1 || moved > 200).toBe(true); // or it begins again at the other end, in the fog
        expect(car.side).toBeLessThan(-3);
      });
      before = now;
    }
  });

  it('are the same ones as long as one sees them, and most of them are from here', () => {
    let before = carsAt(500, 100, () => 'motorway');
    expect(new Set(before.map((c) => c.id)).size).toBe(before.length);
    let changes = 0;
    for (let i = 1; i < 600; i++) {
      const now = carsAt(500 + (i / 30) * 5.9, 100 + i / 30, () => 'motorway');
      now.forEach((car, k) => {
        const isNew = Math.abs(car.ahead - before[k]!.ahead) > 200;
        expect(car.id !== before[k]!.id).toBe(isNew);
        if (isNew) changes++;
      });
      before = now;
    }
    expect(changes).toBeGreaterThan(3);
    const from = (here: string) => Array.from({ length: 1000 }, (_, i) => nationOf(i - 500, here));
    for (const here of nations) expect(from(here).filter((n) => n === here).length).toBeGreaterThan(780);
    expect(new Set(from('AT'))).toEqual(new Set(nations));
  });

  it('are not there on small streets, and nobody overtakes on a narrow road', () => {
    expect(carsAt(500, 9, () => 'street')).toEqual([]);
    expect(carsAt(500, 9, () => 'road').every((car) => car.way === -1)).toBe(true);
  });
});

describe('a way that goes over itself', () => {
  // To the north, around to the east, and back to the west over the first part, where the map has a bridge
  const loop = createPath([[14.4, 50.1, 0], [14.4, 50.14, 200_000], [14.44, 50.14, 330_000], [14.44, 50.12, 430_000], [14.36, 50.12, 700_000]]);
  const { x, z, count } = loop;
  let [low, crossing, best] = [0, 0, Infinity];
  for (let i = 0; i < count; i++) for (let k = i + 100; k < count; k++) {
    const away = Math.hypot(x[k]! - x[i]!, z[k]! - z[i]!);
    if (away < best) [low, crossing, best] = [i, k, away];
  }
  const flat = (from: number, to: number, isBridge: boolean) => line('road', Array.from({ length: to - from + 1 }, (_, k) => [x[from + k]!, z[from + k]!]).flat(), { isBridge });
  const itself: Land = { areas: [], lines: [flat(0, crossing - 6, false), flat(crossing - 6, crossing + 6, true), flat(crossing + 6, count - 1, false)], towns: [] };
  const over = new Road(loop, [{ name: 'Dresden', at: count - 1 }], () => [itself]);

  it('leaves enough room for a truck, and rises to that evenly', () => {
    expect(best).toBeLessThan(step);
    expect(over.heightAt(crossing) - over.heightAt(low)).toBeGreaterThan(5.5);
    for (let i = 1; i < count; i++) expect(Math.abs(over.heightAt(i) - over.heightAt(i - 1)) / step).toBeLessThan(0.13);
  });
});
