import { Box3, type Group, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { resting } from '../dog';
import { natureOf, type Season } from '../outside';
import { buildVehicle } from '../../garage/models/build';
import { swap } from '../../garage/catalogue/rules';
import { trailerLike, trailerTypes } from '../../garage/catalogue/trailers';
import { modelOf, type Vehicle, type VehicleId } from '../../garage/catalogue/vehicles';
import { rows } from '../plan';
import { sizeOf, trailerOf } from '../vehicle';
import { createFairyLights } from './christmas';
import { createDog } from './dog';
import { createTown } from './town';
import { aheadOf, createPart, partsOf } from './vehicle';
import { createYard } from './yard';

const body = (model: Group) => model.children[0] as Mesh;
const triangles = (model: Group) => body(model).geometry.getIndex()!.count / 3;
const all = ['bozena', 'regional', 'longhaul', 'heavy', 'flea', 'van'] as const satisfies VehicleId[];
const createVehicle = (vehicle: Vehicle, trailer = trailerOf(vehicle)) => partsOf({ vehicle, trailer }).map(createPart);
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

it('stays light when trailers stand there, too', () => {
  const most = (looks: Vehicle[][]) => Math.max(...looks.map((parts) => parts.reduce((sum, vehicle, i) => sum + triangles(createPart({ vehicle, isPulled: i > 0 })), 0)));
  const trailers = trailerTypes.flatMap((type) => [undefined, ...(modelOf(type).cargo ?? [])].map((cargo) => trailerLike(type, { model: 'heavy' }, cargo)));
  const full = rows.truck.count * most(trailers.map((trailer) => [{ model: 'heavy' }, trailer])) + rows.van.count * most([[{ model: 'flea' }]]) + rows.trailer.count * most(trailers.map((trailer) => [trailer]));
  expect(triangles(models.town) + triangles(models.yard) + full).toBeLessThan(52_000);
});

it.each(['spring', 'summer', 'autumn', 'winter'] satisfies Season[])('stays light in %s, also with Christmas lights', (season) => {
  const [town, yard] = [createTown(natureOf(season)), createYard(natureOf(season), true)];
  expect(triangles(town) + triangles(yard)).toBeLessThan(30_000);
  for (const model of [town, yard]) expect(body(model).geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
});

describe('a vehicle', () => {
  it.each(all)('stands on the ground and has the planned size: %s', (model) => {
    const { min, max } = boxOf(...vehicles.get(model)!.map(body));
    const size = sizeOf({ vehicle: { model }, trailer: trailerOf({ model }) });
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

describe('a trailer that stands alone', () => {
  const alone = trailerTypes.flatMap((type) => [undefined, ...(modelOf(type).cargo ?? [])].map((cargo) => trailerLike(type, { model: 'regional' }, cargo)));
  /** The lowest corner of the legs, which are in front of all wheels. */
  const legs = (part: Group, vehicle: Vehicle, isPulled: boolean) => {
    const position = body(part).geometry.getAttribute('position');
    const xs = Array.from({ length: position.count }, (_, i) => i).filter((i) => position.getX(i) > aheadOf({ vehicle, isPulled }) - 1.2);
    return Math.min(...xs.map((i) => position.getY(i)));
  };

  it('is in the middle of its place and has the planned size', () => {
    for (const vehicle of alone) {
      const { min, max } = boxOf(body(createPart({ vehicle, isPulled: false })));
      const size = sizeOf({ vehicle, trailer: null });
      const name = `${vehicle.model} ${vehicle.cargo ?? ''}`;
      expect(min.y, name).toBeCloseTo(0, 2);
      expect(Math.abs(max.y - size.y), name).toBeLessThan(0.15);
      expect(Math.abs((max.x - min.x) / 2 - size.x), name).toBeLessThan(0.15);
      expect(Math.abs(max.x + min.x), name).toBeLessThan(0.15);
    }
  });

  it('stands on its legs, and lifts them behind a truck', () => {
    for (const vehicle of alone) {
      expect(legs(createPart({ vehicle, isPulled: false }), vehicle, false)).toBeCloseTo(0, 2);
      expect(legs(createPart({ vehicle, isPulled: true }), vehicle, true)).toBeGreaterThan(0.25);
    }
  });

  it('has its lamps off for good', () => {
    expect(createPart({ vehicle: { model: 'curtain' }, isPulled: false }).children).toHaveLength(1);
    expect(createPart({ vehicle: { model: 'curtain' }, isPulled: true }).children.length).toBeGreaterThan(1);
  });
});

it('hangs the lights at Christmas on what is there', () => {
  for (const vehicle of [...all.map((model): Vehicle => ({ model })), ...trailerTypes.map((model): Vehicle => ({ model })), { model: 'container', cargo: 'container' } satisfies Vehicle]) {
    const [lights, own] = [boxOf(createFairyLights(vehicle).children[0] as Mesh), boxOf(body(createPart({ vehicle, isPulled: false })))];
    own.translate({ x: -aheadOf({ vehicle, isPulled: false }), y: 0, z: 0 } as never);
    expect(own.expandByScalar(0.25).containsBox(lights), vehicle.model).toBe(true);
  }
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
