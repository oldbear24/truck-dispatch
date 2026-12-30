import { describe, expect, it } from 'vitest';
import type { City, Place } from '../api';
import { type CityName, citySides, headingOf, roomsOf, siteSides, sidesOf } from './near';

const place = (id: string, name: string, lon: number, lat: number): Place => ({ id, name, kind: 'port', lon, lat });
const moabit = place('moabit', 'Moabit wholesale market', 13.327, 52.536);
const westhafen = place('westhafen', 'Westhafen river port', 13.342, 52.538);
const south = place('south', 'Großbeeren warehouse district', 13.292, 52.355);

describe('the names of places', () => {
  const sides = (zoom: number, ...places: Place[]) => Object.fromEntries(sidesOf(places, new Map(), zoom));

  it('stand on the right, or on the left where the right is taken', () => {
    expect(sides(11, moabit, westhafen, south)).toEqual({ moabit: 'left', westhafen: 'right', south: 'right' });
  });

  it('for a yard are only there where they fit, but always for the chosen one', () => {
    const site = (id: string, lon: number) => ({ id, name: 'Industrial Park', lon, lat: 52.4, motorwayMinutes: 3 });
    const list = [site('a', 13.3), site('b', 13.32), site('c', 13.34)];
    expect(siteSides(list, undefined, 10).has('b')).toBe(false);
    expect(siteSides(list, 'b', 10).has('b')).toBe(true);
  });

  it('are missing where they would cover something, but come back from nearer', () => {
    const third = place('third', 'Third port', 13.334, 52.537);
    expect(Object.keys(sides(10, westhafen, moabit, third))).toEqual(['westhafen', 'moabit']);
    expect(Object.keys(sides(16, westhafen, moabit, third)).sort()).toEqual(['moabit', 'third', 'westhafen']);
  });
});

describe('the names of cities', () => {
  const city = (id: string, name: string, lon: number, lat: number, more: Partial<CityName> = {}): CityName => ({ id, name, lon, lat, isGoal: false, isStart: false, isMarked: false, hasNumber: false, ...more });
  const [magdeburg, braunschweig, prague, hradec] = [city('m', 'Magdeburg', 11.65, 52.18), city('b', 'Braunschweig', 10.52, 52.27), city('p', 'Prague', 14.61, 50.11), city('h', 'Hradec Králové', 15.83, 50.21)];
  const sides = (zoom: number, ...cities: CityName[]) => Object.fromEntries(citySides(cities, zoom));

  it('do not run into the next city', () => {
    expect(sides(5.5, magdeburg, braunschweig)).toEqual({ m: 'right', b: 'left' });
  });

  it('are always there where a vehicle has loads', () => {
    const between = city('x', 'Between them', 11.1, 52.22);
    expect(sides(5, magdeburg, braunschweig, { ...between, hasNumber: true }).x).toBe('right');
    expect(sides(5, magdeburg, braunschweig, between)).not.toHaveProperty('x');
  });

  it('are always there at home and where an own vehicle is', () => {
    const between = city('x', 'Between them', 11.1, 52.22);
    expect(sides(5, { ...magdeburg, isMarked: true }, { ...braunschweig, isMarked: true }, { ...between, isMarked: true })).not.toHaveProperty('x');
    expect(sides(5, magdeburg, braunschweig, { ...between, isOwn: true }).x).toBe('right');
  });

  it('keep the background away from what they cover', () => {
    const list = [magdeburg, braunschweig, city('x', 'Between them', 11.1, 52.22)];
    const [right, left, nameless] = roomsOf(list, citySides(list, 5));
    expect([right!.side, left!.side]).toEqual(['right', 'left']);
    expect(left!.width).toBeGreaterThan(right!.width);
    expect(nameless!.width).toBe(16);
  });

  it('give way to the large sign of a goal, which is always there and hides as little as possible', () => {
    expect(sides(5.5, prague, hradec)).toEqual({ p: 'right', h: 'right' });
    expect(sides(5.5, { ...prague, isGoal: true }, hradec)).toEqual({ p: 'left', h: 'right' });
    expect(sides(5.5, { ...prague, isGoal: true }, magdeburg)).toEqual({ p: 'right', m: 'right' });
  });

  it('are not cut off at the edge of the map', () => {
    const at = (west: number, east: number) => Object.fromEntries(citySides([magdeburg, braunschweig], 5.5, { west, east }));
    expect(at(5, 20)).toEqual({ m: 'right', b: 'left' });
    expect(at(10, 20)).toEqual({ m: 'right' });
    expect(at(5, 12).m).not.toBe('right');
  });
});

it('puts the name of a city above all of its places', () => {
  const city: City = { id: 'berlin', name: 'Berlin', country: 'DE', lon: 13.33, lat: 52.44, places: [moabit, south] };
  expect(headingOf(city)).toEqual([(13.327 + 13.292) / 2, 52.536]);
  expect(headingOf({ ...city, places: [] })).toEqual([13.33, 52.44]);
});
