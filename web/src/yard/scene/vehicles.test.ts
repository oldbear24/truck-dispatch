import type { Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { parked, solid } from '../models/materials';
import { parking } from '../plan';
import { modelsOf, type YardVehicle } from '../vehicle';
import { secondsIn, secondsOut } from './drive';
import { movesBetween, Vehicles } from './vehicles';

const at = (...places: [id: number, place: number][]) => new Map(places);
const fleet: YardVehicle[] = [...(['bozena', 'regional', 'longhaul'] as const).map((model, i) => ({ id: i + 1, number: i + 1, isHome: true, vehicle: { model } })), { id: 9, number: 9, isHome: true, kind: 'van' }];
const models = modelsOf(fleet);

function setup() {
  const onParked = vi.fn();
  const vehicles = new Vehicles(onParked);
  const wait = (seconds: number) => {
    const arrived: number[] = [];
    for (let t = 0; t < seconds; t += 0.05) arrived.push(...[vehicles.drive(0.05)].filter((place) => place !== undefined));
    return arrived;
  };
  return { vehicles, onParked, wait, parts: () => vehicles.group.children };
}
const shapeOf = (part: { children: unknown[] }) => (part.children[0] as Mesh).geometry;

it('lets a vehicle leave before another one takes its place', () => {
  expect(movesBetween(at([1, 0], [2, 1]), at([2, 1], [3, 0]))).toEqual([{ id: 1, place: 0, way: 'out' }, { id: 3, place: 0, way: 'in' }]);
});

describe('vehicles', () => {
  it('stand in their places at once when nobody watches', () => {
    const { vehicles, parts, onParked } = setup();
    vehicles.setPlaces(at([1, 0], [2, 3], [9, 4]), models, false);
    expect(vehicles.isMoving).toBe(false);
    expect(parts()).toHaveLength(5); // the van has no trailer
    expect(parts()[2]!.position.x).toBe(parking[3]!.x);
    expect(parts()[4]!.position.x).toBe(parking[4]!.x);
    expect(onParked).toHaveBeenLastCalledWith(at([1, 0], [2, 3], [9, 4]));
  });

  it.each([[1, 0, 'truck'], [9, 5, 'van']] as const)('drive home with their lights on and switch them off, vehicle %i', (id, place, kind) => {
    const { vehicles, parts, wait, onParked } = setup();
    vehicles.setPlaces(at([id, place]), models, true);
    expect(vehicles.isUnderWay).toBe(false);
    expect(wait(1)).toEqual([]);
    expect(vehicles.isUnderWay).toBe(true);
    const body = parts()[0]!.children[0] as Mesh;
    expect(body.material).toBe(solid);
    expect(onParked).toHaveBeenLastCalledWith(at());
    expect(wait(secondsIn[kind])).toEqual([place]);
    expect(vehicles.isMoving).toBe(false);
    expect(body.material).toBe(parked);
    expect(parts()[0]!.position.y).toBe(0);
    expect(onParked).toHaveBeenLastCalledWith(at([id, place]));
  });

  it('are gone after they have left, and their shapes too', () => {
    const { vehicles, parts, wait } = setup();
    vehicles.setPlaces(at([1, 0], [2, 1]), models, false);
    const free = vi.spyOn(shapeOf(parts()[0]!), 'dispose');
    vehicles.setPlaces(at([2, 1]), models, true);
    expect(parts()).toHaveLength(4);
    expect(wait(secondsOut.truck + 0.1)).toEqual([]);
    expect(parts()).toHaveLength(2);
    expect(free).toHaveBeenCalled();
  });

  it('do not drive in a long line', () => {
    const { vehicles, parts } = setup();
    vehicles.setPlaces(at([1, 0], [2, 1], [3, 2]), models, true);
    expect(vehicles.isMoving).toBe(false);
    expect(parts()).toHaveLength(6);
  });

  it('do not turn around in the gate', () => {
    const { vehicles, parts } = setup();
    vehicles.setPlaces(at([1, 0]), models, true);
    vehicles.drive(2);
    vehicles.setPlaces(at(), models, true);
    expect(vehicles.isMoving).toBe(false);
    expect(parts()).toHaveLength(0);
  });

  it('say nothing when nothing has changed', () => {
    const { vehicles } = setup();
    expect(vehicles.setPlaces(at([1, 0]), models, false)).toBe(true);
    expect(vehicles.setPlaces(at([1, 0]), modelsOf(fleet), true)).toBe(false);
  });

  it('share their shapes when they look the same', () => {
    const { vehicles, parts } = setup();
    const same = modelsOf(fleet.map((v) => ({ ...v, vehicle: { model: 'regional', paint: { main: '#123456' } } })));
    vehicles.setPlaces(at([2, 0], [3, 1]), same, false);
    expect(shapeOf(parts()[0]!)).toBe(shapeOf(parts()[2]!));
  });

  it('wear fairy lights at Christmas, which shine while they are parked', () => {
    const { vehicles, parts } = setup();
    vehicles.setPlaces(at([1, 0], [9, 4]), models, false);
    const before = parts().map((part) => part.children.length);
    expect(vehicles.setChristmas(true)).toBe(true);
    expect(vehicles.setChristmas(true)).toBe(false);
    const [, trailer, van] = parts();
    for (const part of [trailer!, van!]) {
      expect(part.children.at(-1)!.visible).toBe(true);
      expect((part.children[0] as Mesh).material).toBe(parked);
      expect((part.children.at(-1)!.children[0] as Mesh).material).toBe(solid);
    }
    vehicles.setChristmas(false);
    expect(parts().map((part) => part.children.length)).toEqual(before);
    expect(parts()[1]!.position.x).toBe(parking[0]!.x);
  });

  it('get a new look where they stand', () => {
    const { vehicles, parts } = setup();
    vehicles.setPlaces(at([1, 2]), models, false);
    const before = shapeOf(parts()[0]!);
    expect(vehicles.setPlaces(at([1, 2]), modelsOf([{ ...fleet[0]!, vehicle: { model: 'bozena', paint: { main: '#c9402f' } } }]), true)).toBe(true);
    expect(vehicles.isMoving).toBe(false);
    expect(parts()).toHaveLength(2);
    expect(shapeOf(parts()[0]!)).not.toBe(before);
    expect(parts()[0]!.position.x).toBe(parking[2]!.x);
    expect((parts()[0]!.children[0] as Mesh).material).toBe(parked);
  });
});
