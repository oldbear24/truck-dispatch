import { Box3, type Group, type Mesh } from 'three';
import { expect, it } from 'vitest';
import { truckSize } from '../plan';
import { createTown } from './town';
import { createTractor } from './tractor';
import { createTrailer } from './trailer';
import { createYard } from './yard';

const body = (model: Group) => model.children[0] as Mesh;
const triangles = (model: Group) => body(model).geometry.getIndex()!.count / 3;
const models = { town: createTown(), yard: createYard(), tractor: createTractor('#ffab1a'), trailer: createTrailer('#ffab1a') };

it('makes only numbers that can be drawn', () => {
  for (const model of Object.values(models)) {
    for (const name of ['position', 'normal', 'color']) expect(body(model).geometry.getAttribute(name).array.every(Number.isFinite)).toBe(true);
  }
});

it('stays light with four trucks', () => {
  const { town, yard, tractor, trailer } = models;
  expect(triangles(town) + triangles(yard) + 4 * (triangles(tractor) + triangles(trailer))).toBeLessThan(45_000);
});

it('has trucks that stand on the ground and have the planned size', () => {
  const both = new Box3().setFromObject(body(models.tractor), true).union(new Box3().setFromObject(body(models.trailer), true));
  expect(both.min.y).toBeCloseTo(0, 3);
  expect(both.max.y).toBeCloseTo(truckSize.y, 1);
  expect(Math.max(both.max.x, -both.min.x)).toBeCloseTo(truckSize.x, 0);
});
