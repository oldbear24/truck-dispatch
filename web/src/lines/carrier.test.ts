import { describe, expect, it } from 'vitest';
import { cargoes } from '../admin/cargo';
import type { CarrierTrip, Line, LineStop } from './api';
import { paintOf, signText, wagonsOf, whereIs } from './carrier';

const stop = (id: string): LineStop => ({ id, place: id, city: id, name: `${id} terminal`, at: [0, 0] });
const line = { kind: 'train', stops: [stop('prague'), stop('hamburg')], meters: 1000, orders: [{ cargo: 'Steel', items: [{ id: 5 }, { id: 6 }] }, { cargo: 'Toys', items: [{ id: 9 }] }] } as unknown as Line;
const trip = (from: string, to: string, parts: CarrierTrip['parts']): CarrierTrip => ({ id: 1, from, to, state: 'underway', departsAt: 100, arrivesAt: 400, loads: [9, 5, 6], tonnes: 1, cost: 1, parts, emergency: null });
const back = trip('hamburg', 'prague', [{ startsAt: 100, endsAt: 200, fromMeters: 1000, toMeters: 500 }, { startsAt: 200, endsAt: 300, fromMeters: 500, toMeters: 500 }, { startsAt: 300, endsAt: 400, fromMeters: 500, toMeters: 0 }]);

describe('an own train', () => {
  it('stands at its stop and looks to the other one', () => {
    expect(whereIs({ stop: 'prague', trip: null }, line, 0)).toEqual({ meters: 0, isBack: false, isMoving: false });
    expect(whereIs({ stop: 'hamburg', trip: null }, line, 0)).toEqual({ meters: 1000, isBack: true, isMoving: false });
    expect(whereIs({ stop: 'hamburg', trip: back }, line, 50)).toEqual({ meters: 1000, isBack: true, isMoving: false });
  });
  it('drives, and stands still while something is broken', () => {
    expect(whereIs({ stop: null, trip: back }, line, 150)).toEqual({ meters: 750, isBack: true, isMoving: true });
    expect(whereIs({ stop: null, trip: back }, line, 250)).toEqual({ meters: 500, isBack: true, isMoving: false });
    expect(whereIs({ stop: null, trip: back }, line, 999)).toEqual({ meters: 0, isBack: true, isMoving: false });
  });
  it('has a wagon in the colour of each load, in their order', () => {
    expect(wagonsOf({ trip: back }, line)).toEqual([paintOf('Toys'), paintOf('Steel'), paintOf('Steel')]);
    expect(wagonsOf({ trip: null }, line)).toEqual([]);
  });
  it('gives every usual freight another colour', () => {
    const forVans = ['small_parcels', 'flowers', 'bread', 'medicine', 'tools', 'spare_parts', 'ship_supplies'];
    const all = [...cargoes.map(({ id }) => id), ...forVans].map(paintOf);
    expect(new Set(all).size).toBe(all.length);
    expect(paintOf('something_new')).toBe(paintOf('something_new'));
  });
  it('says where it is', () => {
    expect(signText({ number: 1, stop: 'prague', trip: null }, line, false)).toBe('Train 1, at prague terminal');
    expect(signText({ number: 2, stop: null, trip: back }, line, true)).toBe('Train 2, on its way to prague terminal');
    expect(signText({ number: 2, stop: null, trip: back }, line, false)).toBe('Train 2, stands still on its way to prague terminal');
  });
  it('says what a plane does, also away from its line', () => {
    const air = { ...line, kind: 'plane', alternate: stop('brno') } as unknown as Line;
    const flight = { ...trip('prague', 'hamburg', []), endsAt: 'hamburg' };
    expect(signText({ number: 1, stop: null, trip: flight }, air, false)).toBe('Plane 1, on its way to hamburg terminal');
    expect(signText({ number: 1, stop: null, trip: { ...flight, endsAt: 'brno' } }, air, true)).toBe('Plane 1, on its way to brno terminal');
    expect(signText({ number: 1, stop: null, trip: { ...flight, hold: { kind: 'fog', since: 1, until: 2 } } }, air, false)).toBe('Plane 1, circles and waits for better weather at hamburg terminal');
    expect(signText({ number: 1, stop: 'brno', trip: null }, air, false)).toBe('Plane 1, at brno terminal');
  });
});
