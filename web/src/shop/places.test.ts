import { describe, expect, it } from 'vitest';
import { slots, slotsOf, type Slot } from '../garage';
import { aimAt, groupNames, groups, placesIn, whole } from './places';

const models = ['bozena', 'regional', 'longhaul', 'heavy', 'flea', 'van'] as const;

describe('the places in the workshop', () => {
  it('are each in one group', () => {
    const all = groupNames.flatMap((g): Slot[] => [...groups[g].slots]);
    expect(all.toSorted()).toEqual(Object.keys(slots).toSorted());
  });

  it('are shown when the vehicle has them and there is a choice', () => {
    for (const model of models) {
      const shown = groupNames.flatMap((g) => placesIn(g, model));
      expect(shown.length).toBeGreaterThan(10);
      expect(shown.every((slot) => slotsOf(model).includes(slot))).toBe(true);
    }
    expect(placesIn('body', 'flea')).not.toContain('cab');
    expect(placesIn('body', 'bozena')).not.toContain('cab');
    expect(placesIn('body', 'regional')).toContain('cab');
  });

  it('are looked at from where one sees them', () => {
    expect(aimAt('scheme')).toBe(whole);
    expect(Math.abs(aimAt('sticker-back').around)).toBeGreaterThan(90);
    expect(Math.abs(aimAt('plate').around)).toBeLessThan(45);
  });
});
