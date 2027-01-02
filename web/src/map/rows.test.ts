import { describe, expect, it } from 'vitest';
import type { Truck } from '../api';
import { groupText, type Level, levelAt, shiftOf, standsOf } from './rows';

const of = (id: number, companyId: number, cityId: string | null, placeId: string | null = null) => ({ id, companyId, cityId, placeId, name: `T${id}`, type: 'truck' }) as unknown as Truck;
const many = (from: number, count: number, companyId: number, city = 'prague') => Array.from({ length: count }, (_, i) => of(from + i, companyId, city));
/** Each sign as "vehicle@place in the row", and with how many are in it. */
const signs = (trucks: Truck[], level: Level, selected: number | null = null) => [...standsOf(trucks, 7, level, selected)].map(([id, { row, group }]) => `${id}@${row}${group ? `x${group.length}` : ''}`);

describe('parked vehicles from near by', () => {
  it('stand side by side at each place, and the own ones come first', () => {
    const trucks = [of(1, 8, 'kiel', 'port'), of(2, 7, 'kiel', 'port'), of(3, 8, 'kiel', 'rail'), of(4, 8, 'kiel'), of(5, 7, null)];
    expect(signs(trucks, 'near').sort()).toEqual(['1@1', '2@0', '3@0', '4@0']);
  });
  it('all have a sign of their own, also when there are many, and whoever is chosen', () => {
    const trucks = [...many(1, 12, 7), ...many(20, 12, 8)];
    for (const selected of [null, 5, 25]) {
      const all = [...standsOf(trucks, 7, 'near', selected)];
      expect(all.map(([, { row }]) => row)).toEqual(Array.from({ length: 24 }, (_, i) => i));
      expect(all.some(([, { group }]) => group)).toBe(false);
    }
  });
});

describe('parked vehicles from far away', () => {
  it('need at most two signs for a city on the whole map: one for the own ones, and one for all others', () => {
    expect(signs([...many(1, 5, 7), ...many(20, 10, 8)], 'all')).toEqual(['1@0x5', '20@1x10']);
    expect(signs(many(20, 10, 8), 'all')).toEqual(['20@0x10']);
  });
  it('show some of the own ones in a region, before they are counted', () => {
    expect(signs([...many(1, 3, 7), ...many(20, 2, 8)], 'region')).toEqual(['1@0', '2@1', '3@2', '20@3x2']);
    expect(signs([...many(1, 4, 7), of(20, 8, 'prague')], 'region')).toEqual(['1@0x4', '20@1']);
  });
  it('are as before where there are only one or two', () => {
    for (const level of ['all', 'region'] as const) expect(signs([of(1, 7, 'prague'), of(2, 8, 'prague'), of(3, 8, 'kiel')], level)).toEqual(['1@0', '2@1', '3@0']);
  });
  it('never hide the one that the player has chosen, whoever it belongs to', () => {
    const trucks = [...many(1, 5, 7), ...many(20, 10, 8)];
    expect(signs(trucks, 'all', 4)).toEqual(['4@0', '1@1x4', '20@2x10']);
    expect(signs(trucks, 'all', 25)).toEqual(['25@0', '1@1x5', '20@2x9']);
    expect(signs(trucks, 'all', 999)).toEqual(signs(trucks, 'all'));
  });
  it('are all counted, and nobody twice', () => {
    const trucks = [...many(1, 5, 7), ...many(20, 10, 8), ...many(40, 3, 8, 'kiel'), of(60, 9, 'kiel'), of(61, 7, null)];
    for (const level of ['all', 'region', 'near'] as const) for (const selected of [null, 3, 41]) {
      const seen = [...standsOf(trucks, 7, level, selected)].flatMap(([id, { group }]) => group?.map((t) => t.id) ?? [id]);
      expect(seen.sort((a, b) => a - b), `${level} ${selected}`).toEqual(trucks.filter((t) => t.cityId).map((t) => t.id));
    }
  });
  it('have a sign that says who is in it. What belongs to others stays a number', () => {
    expect(groupText(many(1, 2, 7), true)).toBe('2 of your vehicles: T1, T2');
    expect(groupText(many(1, 10, 8), false)).toBe('10 vehicles of other companies');
  });
});

it('the map is near as soon as it shows the places of a city', () => {
  expect([3.6, 6.4, 6.5, 8.9, 9, 14].map(levelAt)).toEqual(['all', 'all', 'region', 'region', 'near', 'near']);
});
it('vehicles at one stop lie on each other from far away, and take little room', () => {
  expect([0, 1, 2, 3, 9].map((row) => shiftOf(row, false))).toEqual([0, 5, 10, 15, 15]);
  expect([0, 1, 9].map((row) => shiftOf(row, true))).toEqual([0, 38, 342]);
});

describe('trains, planes and boats at one stop', () => {
  const boat = (id: number, cityId: string | null) => ({ id, companyId: 0, cityId, placeId: null, name: `B${id}` });
  it('share a sign from far away, and stand side by side from near by, as the vehicles of a city', () => {
    const fleet = [boat(1, 'hansehafen'), boat(2, 'hansehafen'), boat(3, null), boat(4, 'linz')];
    const all = standsOf(fleet, 0, 'all');
    expect([all.get(1)?.group?.map((b) => b.id), all.has(2), all.has(3), all.get(4)]).toEqual([[1, 2], false, false, { row: 0 }]);
    expect([...standsOf(fleet, 0, 'region')].map(([id, { row }]) => [id, row])).toEqual([[1, 0], [2, 1], [4, 0]]);
    // The one that the player looks at keeps its sign, and the other one is single then.
    expect([...standsOf(fleet, 0, 'all', 2)]).toEqual([[2, { row: 0 }], [1, { row: 1 }], [4, { row: 0 }]]);
  });
  it('have a sign that says what they are', () => {
    expect(groupText([boat(1, 'a'), boat(2, 'a')], true, 'boats')).toBe('2 of your boats: B1, B2');
  });
});
