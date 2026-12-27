import type { Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { parked, solid } from '../models/materials';
import { truckPlaces } from '../plan';
import { secondsIn, secondsOut } from './drive';
import { movesBetween, Trucks } from './trucks';

const at = (...places: [id: number, place: number][]) => new Map(places);

function setup() {
  const onParked = vi.fn();
  const trucks = new Trucks(onParked);
  trucks.build();
  const wait = (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) trucks.drive(0.05); };
  return { trucks, onParked, wait, parts: () => trucks.group.children };
}

it('lets a truck leave before another one takes its place', () => {
  expect(movesBetween(at([1, 0], [2, 1]), at([2, 1], [3, 0]))).toEqual([{ id: 1, place: 0, way: 'out' }, { id: 3, place: 0, way: 'in' }]);
});

describe('trucks', () => {
  it('stand in their places at once when nobody watches', () => {
    const { trucks, parts, onParked } = setup();
    trucks.setPlaces(at([1, 0], [2, 3]), false);
    expect(trucks.isMoving).toBe(false);
    expect(parts()).toHaveLength(4);
    expect(parts()[2]!.position.x).toBe(truckPlaces[3]!.x);
    expect(onParked).toHaveBeenLastCalledWith(at([1, 0], [2, 3]));
  });

  it('drive home with their lights on and switch them off', () => {
    const { trucks, parts, wait, onParked } = setup();
    trucks.setPlaces(at([1, 0]), true);
    wait(1);
    const body = parts()[0]!.children[0] as Mesh;
    expect(body.material).toBe(solid);
    expect(onParked).toHaveBeenLastCalledWith(at());
    wait(secondsIn);
    expect(trucks.isMoving).toBe(false);
    expect(body.material).toBe(parked);
    expect(onParked).toHaveBeenLastCalledWith(at([1, 0]));
  });

  it('are gone after they have left', () => {
    const { trucks, parts, wait } = setup();
    trucks.setPlaces(at([1, 0], [2, 1]), false);
    trucks.setPlaces(at([2, 1]), true);
    expect(parts()).toHaveLength(4);
    wait(secondsOut + 0.1);
    expect(parts()).toHaveLength(2);
  });

  it('do not drive in a long line', () => {
    const { trucks, parts } = setup();
    trucks.setPlaces(at([1, 0], [2, 1], [3, 2]), true);
    expect(trucks.isMoving).toBe(false);
    expect(parts()).toHaveLength(6);
  });

  it('do not turn around in the gate', () => {
    const { trucks, parts } = setup();
    trucks.setPlaces(at([1, 0]), true);
    trucks.drive(2);
    trucks.setPlaces(at(), true);
    expect(trucks.isMoving).toBe(false);
    expect(parts()).toHaveLength(0);
  });

  it('say nothing when nothing has changed', () => {
    const { trucks } = setup();
    expect(trucks.setPlaces(at([1, 0]), false)).toBe(true);
    expect(trucks.setPlaces(at([1, 0]), true)).toBe(false);
  });
});
