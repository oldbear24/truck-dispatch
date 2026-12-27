import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { careAt, careIndex, carePartsOf } from '../catalogue/maintenance';
import type { Slot } from '../catalogue/parts';
import { slotsOf, swap } from '../catalogue/rules';
import { modelOf, type Vehicle, vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import { flickering, floating } from './check';
import { corners, expectSound, looksOf, piecesOf } from './testing';

const triangles = (shape: BufferGeometry) => shape.getIndex()!.count / 3;
const everything = vehicleModels.flatMap(({ id, cargo }): Vehicle[] => [{ model: id }, ...(cargo ?? []).map((c): Vehicle => ({ model: id, cargo: c }))]);
const nameOf = ({ model, cargo }: Vehicle) => (cargo ? `${model} with ${cargo}` : model);

describe('every vehicle', () => {
  it('has sound shapes, stands on the ground and has its size', () => {
    for (const vehicle of everything) {
      for (const isSmall of [false, true]) {
        const kit = buildVehicle(vehicle, null, isSmall);
        const name = `${nameOf(vehicle)}${isSmall ? ', small' : ''}`;
        expectSound(kit, name);
        const shape = kit.body.build();
        shape.computeBoundingBox();
        const { min, max } = shape.boundingBox!;
        expect(Math.abs(min.y), name).toBeLessThan(0.006);
        const size = max.clone().sub(min);
        expect(size.z, name).toBeGreaterThan(1.7);
        expect(size.z, name).toBeLessThan(3.2);
        expect(size.y, name).toBeLessThan(4.2);
        expect(size.x, name).toBeLessThan(10);
      }
    }
  });

  it('fits together with every trailer', () => {
    for (const { id, kind } of vehicleModels) {
      if (kind !== 'tractor') continue;
      const kit = buildVehicle({ model: id });
      // The back of the cab, above the wheels and in the middle, and the front of the longest trailer
      const back = Math.min(...corners(kit).filter((p) => p.y > 1.5 && Math.abs(p.z) < 0.7).map((p) => p.x));
      for (const trailer of vehicleModels.filter((m) => m.kind === 'trailer')) {
        const nose = Math.max(...corners(buildVehicle({ model: trailer.id })).filter((p) => p.y > 1.5).map((p) => p.x));
        expect(nose, `${id} and ${trailer.id}`).toBeLessThan(back);
      }
    }
  });

  it('stays light', () => {
    for (const vehicle of everything) {
      const isTrailer = modelOf(vehicle.model).kind === 'trailer';
      const full = triangles(buildVehicle(vehicle).body.build());
      const small = triangles(buildVehicle(vehicle, null, true).body.build());
      expect(full, nameOf(vehicle)).toBeLessThan(isTrailer ? 5_500 : 8_000);
      expect(small, `${nameOf(vehicle)}, small`).toBeLessThan(isTrailer ? 1_900 : 2_400);
    }
  });

  it('has all its parts, and each of them can be clicked', () => {
    for (const vehicle of everything) {
      const { kind, axles } = modelOf(vehicle.model);
      const kit = buildVehicle(vehicle);
      const seen = new Set([...kit.body.care, ...kit.inner.care].filter((_, i) => i % 4 === 0));
      for (const part of carePartsOf(kind, axles)) {
        expect(seen.has(careIndex(part, 0)), `${part} of ${vehicle.model}`).toBe(true);
        expect(kit.anchors.has(`0:${part}`), `mark for ${part} of ${vehicle.model}`).toBe(true);
      }
      for (const index of seen) expect(careAt(index), `part ${index} of ${vehicle.model}`).toBeDefined();
    }
  });

  it('keeps the parts of a truck and its trailer apart', () => {
    const kit = buildVehicle({ model: 'regional' }, { model: 'curtain' });
    expect(kit.anchors.has('0:brakes') && kit.anchors.has('1:brakes')).toBe(true);
    expect(kit.coats).toHaveLength(2);
  });

  it('does not flicker, and nothing on it floats', () => {
    for (const vehicle of everything) {
      const kit = buildVehicle(vehicle);
      expect(flickering(kit.body.build()), nameOf(vehicle)).toEqual([]);
      expect(floating(piecesOf(kit)), nameOf(vehicle)).toEqual([]);
    }
  });

  it('shows damage and tired springs', () => {
    for (const { id: model } of vehicleModels) {
      const good = looksOf(buildVehicle({ model }));
      expect(looksOf(buildVehicle({ model, condition: { suspension: 10 } }))).not.toBe(good);
      if (modelOf(model).kind !== 'trailer') expect(looksOf(buildVehicle({ model, condition: { body: 10 } }))).not.toBe(good);
      expectSound(buildVehicle({ model, condition: { body: 10, suspension: 10 } }), model);
    }
  });
});

describe('many parts at once', () => {
  it('stays below the limit when a vehicle has a lot of them', () => {
    const lots: Partial<Record<Slot, string>> = {
      lightbar: 'lightbar-round', frontlamps: 'lamps-long', sidelamps: 'lamps-marker', beacons: 'beacons-twin', horns: 'horns-twin', visor: 'visor-painted', mirrors: 'mirrors-chrome',
      bullbar: 'bullbar-full', plate: 'plate-window', mascot: 'mascot-dog', curtains: 'curtains-red', mudguards: 'flaps-sign', exhaust: 'exhaust-stacks', tank: 'tank-chrome', wheels: 'wheels-caps',
    };
    for (const { id, kind } of vehicleModels) {
      if (kind === 'trailer') continue;
      let vehicle: Vehicle = { model: id, name: 'Marta', sign: 'NOVAK' };
      for (const slot of slotsOf(id)) vehicle = swap(vehicle, slot, (lots[slot] ?? null) as never)?.vehicle ?? vehicle;
      expect(triangles(buildVehicle(vehicle).body.build()), id).toBeLessThan(12_000);
    }
  });
});
