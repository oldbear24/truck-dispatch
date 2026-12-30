import { describe, expect, it } from 'vitest';
import type { Truck } from '../api';
import { problemsOf, swap } from '../garage/catalogue/rules';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { changesOf, dressOf, isSame, losesPart, nextName, sideEffect, takeBack, vehicleOf } from './vehicle';

const truck = (o: Partial<Truck>) => ({ type: 'truck', model: 'regional', name: 'Rosie', look: { parts: {}, paint: {}, sign: '' }, ...o }) as Truck;
const now: Vehicle = { model: 'regional', name: 'Rosie', parts: {}, paint: {} };
const prices = { parts: { 'horns-twin': 30000, 'cab-high': 250000, 'roof-fairing': 90000 }, paint: 25000 };

describe('the vehicle of a player', () => {
  it('is what the server says', () => {
    const look = { parts: { horns: 'horns-twin' as const, visor: null }, paint: { main: '#112233' }, sign: 'Tuesday' };
    expect(vehicleOf(truck({ look }))).toEqual({ model: 'regional', name: 'Rosie', ...look });
  });

  it('is shown as far as possible when it has something newer than this page', () => {
    const newer = truck({ model: 'spaceship' as never, look: { parts: { horns: 'horns-choir', wings: 'x' } as never, paint: {}, sign: '' } });
    expect(vehicleOf(newer)).toMatchObject({ model: 'bozena', parts: {} });
    expect(vehicleOf({ ...newer, type: 'van' }).model).toBe('flea');
  });

  it('shows how it looks from outside, on all axles', () => {
    expect(vehicleOf({ ...truck({}), shape: { body: 50, tyres: 70 } }).condition).toEqual({ body: 50, 'tyres-1': 70, 'tyres-2': 70, 'tyres-3': 70 });
    expect(vehicleOf(truck({})).condition).toBeUndefined();
  });

  it('is stored without anything that is standard', () => {
    const vehicle: Vehicle = { ...now, name: ' Rosie ', parts: { exhaust: 'exhaust-low', horns: 'horns-twin' }, paint: { main: '#ffab1a', rims: '#000000' }, sign: '  ' };
    expect(dressOf(vehicle)).toEqual({ name: 'Rosie', look: { parts: { horns: 'horns-twin' }, paint: { rims: '#000000' }, sign: '' } });
    expect(isSame(now, { ...now, parts: { exhaust: 'exhaust-low' }, paint: { main: '#ffab1a' }, sign: '' })).toBe(true);
    // An empty place that is not empty in the standard has to be said.
    expect(dressOf({ model: 'flea', name: 'Flea', parts: { roof: null } }).look.parts).toEqual({ roof: null });
  });
});

describe('the changes', () => {
  it('have a price each, and taking away is free', () => {
    const before: Vehicle = { ...now, parts: { roof: 'roof-wing' } };
    const after: Vehicle = { ...now, name: 'Olga', parts: { horns: 'horns-twin' }, paint: { main: '#112233', rims: '#445566' }, sign: 'TT' };
    expect(changesOf(before, after, prices)).toEqual([
      { id: 'roof', text: 'Without roof edge', price: 0 }, { id: 'horns', text: 'Twin horns', price: 30000 }, { id: 'paint', text: 'New colours', price: 25000 },
      { id: 'name', text: 'The name Olga', price: 0 }, { id: 'sign', text: '“TT” on the mudguards', price: 0 },
    ]);
    expect(changesOf(now, { ...now, parts: { wheels: 'wheels-alloy' } }, prices)[0]!.price).toBeNull();
    expect(changesOf(now, now, prices)).toEqual([]);
  });

  it('are free when the standard part returns, but what was paid is lost', () => {
    const before: Vehicle = { ...now, parts: { wheels: 'wheels-alloy' } };
    expect(changesOf(before, now, prices)).toEqual([{ id: 'wheels', text: 'Steel wheels', price: 0 }]);
    expect(losesPart(before, now)).toBe(true);
    expect([losesPart(now, before), losesPart(before, before)]).toEqual([false, false]);
  });

  it('can be taken back one by one', () => {
    const after: Vehicle = { ...now, name: 'Olga', parts: { horns: 'horns-twin', roof: 'roof-wing' }, paint: { main: '#112233' } };
    let rest = after;
    for (const { id } of changesOf(now, after, prices)) rest = takeBack(now, rest, id);
    expect(isSame(rest, now)).toBe(true);
  });

  it('are always allowed together', () => {
    const paid = swap(now, 'roof', 'roof-fairing')!.vehicle;
    const high = swap(paid, 'cab', 'cab-high')!.vehicle;
    expect(changesOf(paid, high, prices).map((c) => c.id)).toEqual(['cab', 'roof']);
    expect(problemsOf(takeBack(paid, high, 'roof'))).toEqual([]);
  });
});

it('tells which part had to go for another one', () => {
  const paid = swap(now, 'roof', 'roof-fairing')!.vehicle;
  expect(sideEffect(paid, 'cab', 'cab-high')).toBe('“High cab” and “Roof spoiler” do not fit together, so “Roof spoiler” is gone.');
  expect(sideEffect({ model: 'bozena' }, 'sides', 'side-fins')).toBe('“Side spoilers” and “Upright exhaust” do not fit together, so “Low exhaust” is there instead.');
  expect(sideEffect(now, 'horns', 'horns-twin')).toBeNull();
  expect(sideEffect(paid, 'roof', null)).toBeNull();
});

it('has an idea for a name', () => {
  expect(nextName([])).toBe('Rosie');
  expect(nextName(['Rosie'])).toBe('Bruno');
  expect(nextName([], 'Rosie')).toBe('Bruno');
  expect(nextName([], 'Anton')).toBe('Rosie');
});
