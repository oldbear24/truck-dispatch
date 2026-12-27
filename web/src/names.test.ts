import { describe, expect, it } from 'vitest';
import type { Place } from './api';
import { type Names, endsBetween, laneText, standsAt, tripEnds } from './names';

const places = [
  { id: 'malesice', name: 'Malešice warehouse district', kind: 'warehouse' }, { id: 'kladno', name: 'Kladno town centre', kind: 'town' },
  { id: 'novak', name: 'Mr. Novák', kind: 'customer' },
] as Place[];
const names: Names = { city: (id) => ({ prague: 'Prague', kiel: 'Kiel' })[id]!, place: (id) => places.find((p) => p.id === id) };

describe('where a trip goes', () => {
  it('is a city, if it goes to another one', () => {
    expect(endsBetween(names, { from: 'prague', to: 'kiel', fromPlace: 'malesice', toPlace: 'kladno' }).to).toEqual({ name: 'Kiel', at: 'in Kiel' });
  });

  it('is a place, if it stays in one city', () => {
    expect(endsBetween(names, { from: 'prague', to: 'prague', fromPlace: 'malesice', toPlace: 'kladno' }))
      .toEqual({ from: { name: 'Malešice', at: 'at Malešice warehouse district' }, to: { name: 'Kladno', at: 'in Kladno' } });
  });

  it('can be a person', () => {
    expect(endsBetween(names, { from: 'prague', to: 'prague', fromPlace: 'malesice', toPlace: 'novak' }).to).toEqual({ name: 'Mr. Novák', at: "at Mr. Novák's" });
  });

  it('does not count the short drive to the load', () => {
    const leg = { routeId: 'a', meters: 1000 };
    const legs = [{ ...leg, fromPlace: 'kladno', toPlace: 'malesice', loaded: false }, { ...leg, fromPlace: 'malesice', toPlace: 'kladno', loaded: true }];
    expect(tripEnds(names, { from: 'prague', to: 'prague', legs }).from.name).toBe('Malešice');
  });

  it('fits into a list, also without places', () => {
    expect(laneText(names, { from: 'prague', to: 'kiel' })).toBe('Prague to Kiel');
    expect(laneText(names, { from: 'prague', to: 'prague' })).toBe('In and around Prague');
    expect(laneText(names, { from: 'prague', to: 'prague', fromPlace: 'malesice', toPlace: 'kladno' })).toBe('Malešice to Kladno');
  });
});

it('names a small town, and otherwise the city', () => {
  expect([standsAt(names, 'prague', 'kladno').at, standsAt(names, 'prague', 'malesice').at, standsAt(names, 'prague', null).at]).toEqual(['in Kladno', 'in Prague', 'in Prague']);
});
