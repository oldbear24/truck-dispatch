import { describe, expect, it } from 'vitest';
import { hasSticker } from '../models/art';
import { careAt, careIndex, type CarePart, careParts, carePartsOf } from './maintenance';
import { type PartId, partOf, parts, type Slot, slots } from './parts';
import { canPull, fittedOn, isAllowed, partsFor, problemsOf, slotsOf, swap } from './rules';
import { brands, modelOf, type Vehicle, type VehicleId, vehicleModels } from './vehicles';

const ids = vehicleModels.map((m) => m.id);

describe('the catalogue', () => {
  it('has names of its own for everything', () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length);
    for (const { name, description } of [...parts, ...vehicleModels]) {
      expect(name).toMatch(/\S/);
      expect(description).toMatch(/^\S.*[.!?]$/s);
    }
    for (const { kind, brand } of vehicleModels) expect(kind === 'trailer' ? brand === undefined : brand! in brands).toBe(true);
  });

  it('only talks about parts and vehicles that are there', () => {
    for (const part of parts) {
      expect(part.fits.length).toBeGreaterThan(0);
      expect(part.fits.filter((id) => !ids.includes(id))).toEqual([]);
      expect((part.excludes ?? []).filter((id) => !partOf(id))).toEqual([]);
      if (part.slots.includes('sticker-door')) expect(hasSticker(part.id)).toBe(true);
    }
  });

  it('sells vehicles that are complete and allowed', () => {
    for (const model of ids) {
      expect(problemsOf({ model })).toEqual([]);
      for (const slot of slotsOf(model)) if (slots[slot].isNeeded) expect(fittedOn({ model })[slot]).toBeDefined();
    }
  });

  it('gives every truck and van something to choose for each wish', () => {
    for (const { id, kind, isOld } of vehicleModels) {
      if (kind === 'trailer') continue;
      // Nobody made light bars, visors or beacons for a truck of 1955. There is less to choose for one from a barn.
      if (isOld) for (const slot of ['scheme', 'wheels', 'mirrors', 'curtains', 'plate', 'mascot', 'exhaust'] as const) expect(partsFor(id, slot).length, `${slot} of ${id}`).toBeGreaterThan(1);
      else for (const slot of ['scheme', 'wheels', 'lightbar', 'beacons', 'visor', 'mirrors', 'curtains', 'plate', 'mascot'] as const) expect(partsFor(id, slot).length, `${slot} of ${id}`).toBeGreaterThan(1);
    }
  });
});

describe('the rules', () => {
  it('find what is wrong', () => {
    expect(problemsOf({ model: 'flea', parts: { cab: 'cab-day' } })).toEqual([{ kind: 'does not fit', slot: 'cab', part: 'cab-day' }]);
    expect(problemsOf({ model: 'regional', parts: { tank: 'horns-twin' } })).toEqual([{ kind: 'does not fit', slot: 'tank', part: 'horns-twin' }]);
    expect(problemsOf({ model: 'regional', parts: { wheels: null } })).toEqual([{ kind: 'missing', slot: 'wheels' }]);
    expect(problemsOf({ model: 'regional', parts: { roof: 'roof-fairing', cab: 'cab-high' } })).toEqual([{ kind: 'exclude each other', parts: ['cab-high', 'roof-fairing'] }]);
    expect(isAllowed({ model: 'regional', parts: { roof: 'roof-fairing' } })).toBe(true);
  });

  it('say what changes, before the player agrees', () => {
    const truck = { model: 'regional' as const, name: 'Marta', parts: { skirts: 'skirts-truck' as PartId } };
    expect(swap(truck, 'tank', 'tank-chrome')).toEqual({
      vehicle: { ...truck, parts: { tank: 'tank-chrome' } },
      changes: [{ slot: 'skirts', from: 'skirts-truck', because: 'tank-chrome' }, { slot: 'tank', from: 'tank-standard', to: 'tank-chrome' }],
    });
    expect(truck.parts).toEqual({ skirts: 'skirts-truck' }); // the old one stays as it was
    expect(swap(truck, 'skirts', null)?.vehicle.parts).toEqual({});
    expect(swap(truck, 'skirts', 'skirts-truck')?.changes).toEqual([]);
  });

  it('find another needed part when the standard one is in the way', () => {
    // Božena leaves the factory with an upright exhaust, which stands where side spoilers go.
    const { vehicle, changes } = swap<Pick<Vehicle, 'model' | 'parts'>>({ model: 'bozena' }, 'sides', 'side-fins')!;
    expect(changes).toContainEqual({ slot: 'exhaust', from: 'exhaust-stack', to: 'exhaust-low', because: 'side-fins' });
    expect(isAllowed(vehicle)).toBe(true);
    expect(swap(vehicle, 'exhaust', 'exhaust-stack')?.vehicle.parts).toEqual({});
  });

  it('take nothing away that is needed, and put nothing where it does not fit', () => {
    expect(swap({ model: 'van' }, 'wheels', null)).toBeNull();
    expect(swap({ model: 'van' }, 'roof', 'roof-fairing')).toBeNull();
    expect(swap({ model: 'van' }, 'roof', 'mascot-dog')).toBeNull();
  });

  it('never lead to a combination that is not allowed', () => {
    for (const model of ids) {
      let vehicle: { model: VehicleId; parts?: Partial<Record<Slot, PartId | null>> } = { model };
      for (const slot of [...slotsOf(model), ...slotsOf(model).toReversed()]) {
        for (const { id } of partsFor(model, slot)) {
          const next = swap(vehicle, slot, id);
          expect(next, `${id} on ${model}`).not.toBeNull();
          expect(problemsOf(next!.vehicle), `${id} on ${model}`).toEqual([]);
          expect(fittedOn(next!.vehicle)[slot]).toBe(id);
          vehicle = next!.vehicle as typeof vehicle;
        }
      }
    }
  });

  it('know who can pull what', () => {
    expect(canPull('bozena', 'curtain')).toBe(true);
    expect(canPull('city', 'curtain')).toBe(false);
    expect(canPull('regional', 'flea')).toBe(false);
  });
});

describe('the parts for maintenance', () => {
  it('have a number of their own, also on the trailer', () => {
    const all = (Object.keys(careParts) as CarePart[]).flatMap((part) => ([0, 1] as const).map((unit) => ({ part, unit })));
    expect(new Set(all.map(({ part, unit }) => careIndex(part, unit))).size).toBe(all.length);
    for (const one of all) expect(careAt(careIndex(one.part, one.unit))).toEqual(one);
    expect(careAt(0)).toBeUndefined();
  });

  it('are the ones of the plan', () => {
    expect(carePartsOf('trailer', 3)).toEqual(['tyres', 'brakes', 'body']);
    const { kind, axles } = modelOf('heavy');
    expect(carePartsOf(kind, axles)).toEqual(['engine', 'oil', 'cooling', 'gearbox', 'brakes', 'tyres-1', 'tyres-2', 'tyres-3', 'battery', 'suspension', 'body']);
  });
});
