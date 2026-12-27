import { Box3, type Group, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { resting } from '../dog';
import { natureOf, type Season } from '../outside';
import { buildVehicle } from '../../garage/models/build';
import { swap } from '../../garage/catalogue/rules';
import type { Vehicle, VehicleId } from '../../garage/catalogue/vehicles';
import { sizeOf } from '../plan';
import { createDog } from './dog';
import { createTown } from './town';
import { createVehicle } from './vehicle';
import { createYard } from './yard';

const body = (model: Group) => model.children[0] as Mesh;
const triangles = (model: Group) => body(model).geometry.getIndex()!.count / 3;
const all = ['bozena', 'regional', 'longhaul', 'heavy', 'flea', 'van'] as const satisfies VehicleId[];
const vehicles = new Map(all.map((model) => [model, createVehicle({ model })]));
const models = { town: createTown(natureOf()), yard: createYard(natureOf()), ...Object.fromEntries([...vehicles].flatMap(([model, parts]) => parts.map((part, i) => [`${model} ${i}`, part]))) };
const boxOf = (...parts: Mesh[]) => parts.reduce((box, part) => box.union(new Box3().setFromObject(part, true)), new Box3());

it('makes only numbers that can be drawn', () => {
  for (const model of Object.values(models)) {
    for (const name of ['position', 'normal', 'color']) expect(body(model).geometry.getAttribute(name).array.every(Number.isFinite)).toBe(true);
  }
});

it('stays light with a full yard', () => {
  const of = (model: VehicleId) => vehicles.get(model as (typeof all)[number])!.reduce((sum, part) => sum + triangles(part), 0);
  expect(triangles(models.town) + triangles(models.yard) + 4 * of('heavy') + 2 * of('flea')).toBeLessThan(52_000);
});

it.each(['spring', 'summer', 'autumn', 'winter'] satisfies Season[])('stays light in %s, also with Christmas lights', (season) => {
  const [town, yard] = [createTown(natureOf(season)), createYard(natureOf(season), true)];
  expect(triangles(town) + triangles(yard)).toBeLessThan(30_000);
  for (const model of [town, yard]) expect(body(model).geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
});

describe('a vehicle', () => {
  it.each(all)('stands on the ground and has the planned size: %s', (model) => {
    const { min, max } = boxOf(...vehicles.get(model)!.map(body));
    const size = sizeOf(model);
    expect(min.y).toBeCloseTo(0, 2);
    expect(Math.abs(max.y - size.y)).toBeLessThan(0.15);
    expect(Math.abs((max.x - min.x) / 2 - size.x)).toBeLessThan(0.3);
    expect(Math.abs(max.x + min.x)).toBeLessThan(0.65); // its middle is the origin
  });

  it.each(all)('is the same as in the garage, with every part: %s', (model) => {
    const count = (vehicle: Vehicle) => body(createVehicle(vehicle)[0]!).geometry.getAttribute('position').count;
    const shaped = ([['lightbar', 'lightbar-round'], ['bullbar', 'bullbar-low'], ['beacons', 'beacons-twin']] as const).reduce<Vehicle>((v, [slot, id]) => swap(v, slot, id)?.vehicle ?? v, { model });
    for (const vehicle of [{ model }, shaped]) expect(count(vehicle)).toBe(buildVehicle(vehicle, null, true).body.position.length / 3);
    expect(count(shaped)).toBeGreaterThan(count({ model }));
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
