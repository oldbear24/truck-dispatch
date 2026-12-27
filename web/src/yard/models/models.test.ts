import { Box3, type Group, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { resting } from '../dog';
import { natureOf, type Season } from '../outside';
import { sizes } from '../plan';
import { bozena, flea, lookOf } from '../vehicle';
import { createDog } from './dog';
import { createTown } from './town';
import { createTractor } from './tractor';
import { createTrailer } from './trailer';
import { createVan } from './van';
import { createYard } from './yard';

const body = (model: Group) => model.children[0] as Mesh;
const triangles = (model: Group) => body(model).geometry.getIndex()!.count / 3;
const modern = lookOf({ number: 2 });
const extras = { ...modern, spoiler: true, skirts: true, extraLights: true };
const models = {
  town: createTown(natureOf()), yard: createYard(natureOf()), tractor: createTractor(modern), trailer: createTrailer(modern),
  old: createTractor(bozena), oldTrailer: createTrailer(bozena), decorated: createTractor(extras), decoratedTrailer: createTrailer(extras), van: createVan(flea),
};
const boxOf = (...parts: Mesh[]) => parts.reduce((box, part) => box.union(new Box3().setFromObject(part, true)), new Box3());

it('makes only numbers that can be drawn', () => {
  for (const model of Object.values(models)) {
    for (const name of ['position', 'normal', 'color']) expect(body(model).geometry.getAttribute(name).array.every(Number.isFinite)).toBe(true);
  }
});

it('stays light with a full yard', () => {
  const { town, yard, tractor, trailer, van } = models;
  expect(triangles(town) + triangles(yard) + 4 * (triangles(tractor) + triangles(trailer)) + 2 * triangles(van)).toBeLessThan(52_000);
});

it.each(['spring', 'summer', 'autumn', 'winter'] satisfies Season[])('stays light in %s, also with Christmas lights', (season) => {
  const [town, yard] = [createTown(natureOf(season)), createYard(natureOf(season), true)];
  expect(triangles(town) + triangles(yard)).toBeLessThan(30_000);
  for (const model of [town, yard]) expect(body(model).geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
});

describe('vehicles stand on the ground and have the planned size', () => {
  it.each([['new truck', models.tractor, models.trailer], ['old truck', models.old, models.oldTrailer]])('%s', (_, tractor, trailer) => {
    const both = boxOf(body(tractor), body(trailer));
    expect(both.min.y).toBeCloseTo(0, 3);
    expect(both.max.y).toBeCloseTo(sizes.truck.y, 1);
    expect(Math.max(both.max.x, -both.min.x)).toBeCloseTo(sizes.truck.x, 0);
  });

  it('van', () => {
    const box = boxOf(body(models.van));
    expect(box.min.y).toBeCloseTo(0, 3);
    for (const [size, most] of [[box.max.y, sizes.van.y], [box.max.x, sizes.van.x], [-box.min.x, sizes.van.x]] as const) {
      expect(size).toBeGreaterThan(most * 0.9);
      expect(size).toBeLessThan(most * 1.1 + 0.1);
    }
    expect(box.max.x - box.min.x).toBeLessThan(sizes.truck.x); // much shorter than a truck
  });
});

describe('the dog', () => {
  const poses = {
    sleeping: resting({ bed: 'blanket', isAwake: false }), awake: resting({ bed: 'blanket', isAwake: true }),
    standing: { ...resting({ bed: 'blanket', isAwake: true }), up: 1 }, trotting: { ...resting({ bed: 'blanket', isAwake: true }), up: 1, walked: 1.3 },
  };

  it('stays on the ground and gets up to his full height', () => {
    const { mesh, pose } = createDog();
    const heights = Object.values(poses).map((now) => {
      pose(now);
      const { min, max } = boxOf(mesh);
      expect(min.y).toBeGreaterThan(-0.12);
      expect(min.y).toBeLessThan(0.15);
      return max.y;
    });
    expect(heights[0]!).toBeLessThan(heights[1]!);
    expect(heights[1]!).toBeLessThan(heights[2]!);
    expect(heights[2]!).toBeLessThan(2);
    expect(mesh.geometry.getIndex()!.count / 3).toBeLessThan(1500);
  });

  it('is one mesh, and a pose does not change his shape for good', () => {
    const { mesh, pose } = createDog();
    expect(mesh).toBeInstanceOf(Mesh);
    pose(poses.sleeping);
    const before = [...mesh.geometry.getAttribute('position').array];
    pose(poses.trotting);
    pose(poses.sleeping);
    expect([...mesh.geometry.getAttribute('position').array]).toEqual(before);
  });
});
