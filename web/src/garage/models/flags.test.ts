import { Box3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { PartId } from '../catalogue/parts';
import { partsFor } from '../catalogue/rules';
import { flagIds, type Vehicle, vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import { flickering, floating } from './check';
import { flags } from './flags';
import { corners, expectSound, piecesOf } from './testing';

const cabs = vehicleModels.filter(({ kind }) => kind !== 'trailer').map(({ id }) => id);
/** What a value adds to a vehicle, as the box around it. */
function boxOf(plain: Vehicle, full: Vehicle): Box3 {
  const known = new Set(corners(buildVehicle(plain)).map((c) => c.toArray().join()));
  return new Box3().setFromPoints(corners(buildVehicle(full)).filter((c) => !known.has(c.toArray().join())));
}

describe('the flags on the dashboard', () => {
  it('fill their whole field without gaps', () => {
    for (const id of flagIds) {
      const areas = flags[id].filter(({ lift }) => !lift).map(({ corners: c }) => c.reduce((sum, [x, y], i) => sum + (x * c[(i + 1) % 4]![1] - c[(i + 1) % 4]![0] * y) / 2, 0));
      expect(areas.every((a) => a > 0), id).toBe(true);
      expect(areas.reduce((a, b) => a + b), id).toBeCloseTo(1, 6);
    }
  });

  it.each(cabs)('on %s leave the driver, the name plate and every mascot free', (model) => {
    const mascots: (PartId | null)[] = [null, ...partsFor(model, 'mascot').map(({ id }) => id)];
    for (const mascot of mascots) {
      const plain: Vehicle = { model, name: 'Marta', parts: { plate: 'plate-window', mascot } };
      const box = boxOf(plain, { ...plain, flags: flagIds });
      expect(box.min.z, `${mascot}`).toBeGreaterThanOrEqual(0);
      const plate = boxOf({ ...plain, parts: { plate: null, mascot } }, plain);
      // Their poles are behind the plate, and the flags above it.
      expect(box.max.x).toBeLessThan(plate.max.x);
      expect(box.max.y - plate.max.y).toBeGreaterThan(0.05);
      if (!mascot || mascot === 'mascot-scarf') continue;
      const pet = boxOf({ ...plain, parts: { plate: 'plate-window', mascot: null } }, plain);
      expect(box.min.z > pet.max.z - 0.012 || box.max.z < pet.min.z + 0.012, `${mascot}: ${box.min.z}–${box.max.z}, ${pet.min.z}–${pet.max.z}`).toBe(true);
    }
  });

  it.each(cabs)('on %s are sound, do not flicker and do not float', (model) => {
    for (const parts of [{}, { plate: 'plate-window', mascot: 'mascot-dog' }] as const) {
      const plain = buildVehicle({ model, name: 'Marta', parts });
      const kit = buildVehicle({ model, name: 'Marta', parts, flags: flagIds });
      expectSound(kit, model);
      expect((kit.body.index.length - plain.body.index.length) / 3).toBeLessThan(260);
      expect(flickering(kit.body.build())).toEqual([]);
      expect(floating(piecesOf(kit))).toEqual([]);
    }
  });

  it('are small on the glass from far away, and only one of each country is there', () => {
    const count = (list: Vehicle['flags']) => buildVehicle({ model: 'bozena', flags: list }, null, true).body.index.length;
    expect(count([])).toBe(count(undefined));
    expect(count(['CZ'])).toBeGreaterThan(count([]));
    expect(count(['CZ', 'CZ'])).toBe(count(['CZ']));
    expect(count(['CZ', 'XX' as 'CZ'])).toBe(count(['CZ']));
  });
});
