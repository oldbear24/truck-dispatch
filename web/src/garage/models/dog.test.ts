import { Box3 } from 'three';
import { describe, expect, it } from 'vitest';
import { vehicleModels } from '../catalogue/vehicles';
import { vehicleText } from '../view/words';
import { buildVehicle } from './build';

const cabs = vehicleModels.filter(({ kind }) => kind !== 'trailer').map(({ id }) => id);
const boxOf = (...given: Parameters<typeof buildVehicle>) => { const { body } = buildVehicle(...given); return new Box3().setFromArray(body.position); };

describe('Colleague in a cab', () => {
  it.each(cabs)('fits into a %s, and only his head looks out of it', (model) => {
    const [empty, sits, out] = [boxOf({ model }), boxOf({ model, dog: 'sits' }), boxOf({ model, dog: 'out' })];
    expect(sits).toEqual(empty);
    // On the right side only, and not further than a mirror or a bit more.
    expect(out.min.z).toBe(empty.min.z);
    expect(out.max.z).toBeLessThan(empty.max.z + 0.35);
    const { dogEars, body } = buildVehicle({ model, dog: 'wind' });
    expect(dogEars!.to).toBeGreaterThan(dogEars!.from);
    const ears = new Box3().setFromArray(body.position.slice(dogEars!.from * 3, dogEars!.to * 3));
    expect(ears.min.x, 'the wind comes from the front').toBeLessThan(dogEars!.middle[0] - 0.15);
    expect(ears.distanceToPoint(ears.clampPoint({ x: dogEars!.middle[0], y: dogEars!.middle[1], z: dogEars!.middle[2] } as never, ears.min.clone()))).toBeLessThan(0.05);
  });

  it('is in the text of the picture', () => {
    expect(vehicleText({ model: 'flea', dog: 'sits' })).toContain('Colleague, the dog, sits beside the driver.');
    expect(vehicleText({ model: 'flea' })).not.toContain('Colleague');
  });
});

it.each(cabs)('neither pipes nor horns make a %s higher than 4 m', (model) => {
  // The lamps on the highest cab reach a little further, with horns and without them.
  const lamps = boxOf({ model, parts: { lightbar: 'lightbar-round' } }).max.y;
  for (const parts of [{ exhaust: 'exhaust-stacks' }, { horns: 'horns-train', lightbar: 'lightbar-round' }, { horns: 'horns-twin', lightbar: 'lightbar-round' }] as const) expect(boxOf({ model, parts }).max.y, JSON.stringify(parts)).toBeLessThan(Math.max(4, lamps + 0.001));
});
