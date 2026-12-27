import { describe, expect, it } from 'vitest';
import type { City, Place } from '../api';
import { headingOf, sidesOf } from './near';

const place = (id: string, name: string, lon: number, lat: number): Place => ({ id, name, kind: 'port', lon, lat });
const moabit = place('moabit', 'Moabit wholesale market', 13.327, 52.536);
const westhafen = place('westhafen', 'Westhafen river port', 13.342, 52.538);
const south = place('south', 'Großbeeren warehouse district', 13.292, 52.355);

describe('the names of places', () => {
  const sides = (zoom: number, ...places: Place[]) => Object.fromEntries(sidesOf(places, new Map(), zoom));

  it('stand on the right, or on the left where the right is taken', () => {
    expect(sides(11, moabit, westhafen, south)).toEqual({ moabit: 'left', westhafen: 'right', south: 'right' });
  });

  it('are missing where they would cover something, but come back from nearer', () => {
    const third = place('third', 'Third port', 13.334, 52.537);
    expect(Object.keys(sides(10, westhafen, moabit, third))).toEqual(['westhafen', 'moabit']);
    expect(Object.keys(sides(16, westhafen, moabit, third)).sort()).toEqual(['moabit', 'third', 'westhafen']);
  });
});

it('puts the name of a city above all of its places', () => {
  const city: City = { id: 'berlin', name: 'Berlin', country: 'DE', lon: 13.33, lat: 52.44, places: [moabit, south] };
  expect(headingOf(city)).toEqual([(13.327 + 13.292) / 2, 52.536]);
  expect(headingOf({ ...city, places: [] })).toEqual([13.33, 52.44]);
});
