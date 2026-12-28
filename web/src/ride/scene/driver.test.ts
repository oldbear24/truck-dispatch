import { Box3, Mesh, type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { VehicleId } from '../../garage/catalogue/vehicles';
import { buildVehicle } from '../../garage/models/build';
import { Driver } from './driver';

const boxOf = (driver: Driver) => {
  driver.group.updateMatrixWorld(true);
  return new Box3().setFromObject(driver.group, true);
};

describe('the driver', () => {
  it.each(['bozena', 'regional', 'longhaul', 'heavy', 'city', 'flea', 'van'] satisfies VehicleId[])('fits into the cab and holds the wheel: %s', (model) => {
    const kit = buildVehicle({ model });
    const cab = new Box3().setFromBufferAttribute(kit.body.build().getAttribute('position') as never);
    const { seat, wheel } = kit.cockpit!;
    const driver = new Driver({ face: 5, age: 40 }, kit.cockpit!);
    const { min, max } = boxOf(driver);
    expect(max.y).toBeLessThan(cab.max.y - 0.03);
    expect(max.x).toBeLessThan(cab.max.x);
    expect(min.z).toBeGreaterThan(cab.min.z);
    expect(max.z).toBeLessThan(0.1); // on the left seat
    expect(seat[2]).toBeLessThan(0);
    expect(max.x).toBeGreaterThan(wheel[0] - 0.1);
  });

  it('always looks the same for the same number, stays light and never jumps', () => {
    const cockpit = buildVehicle({ model: 'regional' }).cockpit!;
    const shapes = Array.from({ length: 40 }, (_, face) => {
      const driver = new Driver({ face, age: 25 + face }, cockpit);
      let [triangles, numbers] = [0, ''];
      driver.group.traverse((part) => {
        if (!(part instanceof Mesh)) return;
        const { position, color } = part.geometry.attributes;
        expect([...position.array, ...color.array].every(Number.isFinite)).toBe(true);
        triangles += position.count / 3;
        numbers += color.array.reduce((sum: number, v: number, i: number) => sum + v * ((i % 97) + 1), 0).toFixed(1);
      });
      expect(triangles).toBeLessThan(900);
      let before: Vector3 | null = null;
      for (let t = 0; t < 40; t += 1 / 30) {
        driver.move(t);
        const { x, y, z } = driver.group.children[1]!.rotation;
        const now = driver.group.position.clone().set(x, y, z);
        if (before) expect(now.distanceTo(before)).toBeLessThan(0.35);
        before = now;
      }
      return numbers;
    });
    expect(new Set(shapes).size).toBeGreaterThan(35);
  });
});

it('nobody sits in a vehicle itself, so a parked one is empty', () => {
  const [plain, again] = [buildVehicle({ model: 'regional' }), buildVehicle({ model: 'regional' })];
  expect(plain.body.position.length).toBe(again.body.position.length);
  expect(buildVehicle({ model: 'curtain' }).cockpit).toBeNull();
  expect(buildVehicle({ model: 'regional' }, null, true).cockpit).toBeNull();
});
