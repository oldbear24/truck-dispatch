import { describe, expect, it } from 'vitest';
import { homeText, park, type YardTruck } from './places';

/** Trucks 1 to n with ids 11 and up, of which some are at home. */
const fleet = (count: number, ...home: number[]): YardTruck[] =>
  Array.from({ length: count }, (_, i) => ({ id: 11 + i, number: i + 1, isHome: home.includes(i + 1) }));
const none = new Map<number, number>();

describe('parking', () => {
  it('gives every truck its own place and leaves the others empty', () => {
    expect(park(none, fleet(3, 1, 3))).toEqual(new Map([[11, 0], [13, 2]]));
    expect(park(none, fleet(3))).toEqual(none);
  });

  it('does not depend on the order of the trucks', () => {
    expect(park(none, fleet(4, 2, 4).toReversed())).toEqual(park(none, fleet(4, 2, 4)));
  });

  it('never moves a parked truck for another one', () => {
    const guest = park(none, fleet(6, 5));
    expect(guest).toEqual(new Map([[15, 0]]));
    const both = park(guest, fleet(6, 1, 5));
    expect(both).toEqual(new Map([[15, 0], [11, 1]]));
    expect(park(both, fleet(6, 1))).toEqual(new Map([[11, 1]]));
  });

  it('leaves out trucks without room', () => {
    const full = park(none, fleet(6, 1, 2, 3, 4, 5, 6));
    expect([...full.keys()]).toEqual([11, 12, 13, 14]);
    expect(new Set(full.values()).size).toBe(4);
  });
});

it('says in words which trucks are at home', () => {
  expect(homeText(fleet(3, 1, 2, 3))).toBe('Trucks 1, 2 and 3 are in your yard.');
  expect(homeText(fleet(3, 2))).toBe('Truck 2 is in your yard.');
  expect(homeText(fleet(1))).toBe('Your yard is empty. All trucks are away.');
  expect(homeText([])).toBe('Your yard is empty.');
});
