import { describe, expect, it } from 'vitest';
import { bozena, flea, lookOf, modelsOf, nameOf } from './vehicle';

describe('the look of a vehicle', () => {
  it('makes the first truck the old green one, and only that one', () => {
    expect(lookOf({ number: 1 })).toEqual(bozena);
    const later = [2, 3, 4, 5, 6, 7, 8, 9].map((number) => lookOf({ number }));
    for (const look of later) {
      expect(look.paint).not.toBe(bozena.paint);
      expect(look.cab).toBe('large');
      expect(look.wear).toBeLessThan(bozena.wear);
    }
    expect(new Set(later.slice(0, 6).map((look) => look.paint)).size).toBe(6);
  });

  it('has the old van as its only van so far', () => {
    expect(lookOf({ number: 1, kind: 'van' })).toEqual(flea);
  });

  it('keeps everything that the player has chosen', () => {
    expect(lookOf({ number: 3, look: { paint: '#ffffff', spoiler: true } })).toMatchObject({ paint: '#ffffff', spoiler: true, cab: 'large', trim: '#2f4256' });
    expect(lookOf({ number: 1, look: { wear: 0 } })).toEqual({ ...bozena, wear: 0 });
    expect(lookOf({ number: 1, look: { paint: '#c9402f' } })).toMatchObject({ paint: '#c9402f', cab: 'large' });
  });
});

it('takes a vehicle for a truck when it says nothing else', () => {
  expect(modelsOf([{ id: 7, number: 2, isHome: true }]).get(7)!.kind).toBe('truck');
});

it('calls vehicles by their name, or else by their number', () => {
  expect(nameOf({ number: 3 })).toBe('Truck 3');
  expect(nameOf({ number: 3, kind: 'van' })).toBe('Van 3');
  expect(nameOf({ number: 3, kind: 'van', name: 'Flea' })).toBe('Flea');
});
