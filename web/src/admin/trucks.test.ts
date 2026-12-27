import { describe, expect, it } from 'vitest';
import type { PlayerTruck } from './api';
import { fleetText, truckText } from './trucks';

const name = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
const parked: PlayerTruck = { id: 1, number: 1, type: 'truck', name: 'Božena', city: 'kiel', place: 'kiel-east', trip: null, hasNext: false, trouble: null, model: 'bozena', look: { parts: {}, paint: {}, sign: '' }, driver: 'You', isLeased: false };
const driving: PlayerTruck = { ...parked, id: 2, city: null, place: null, trip: { from: 'kiel', to: 'brno', fromPlace: null, toPlace: null, cargo: 'car_parts', arrivesAt: Date.now() } };
const van: PlayerTruck = { ...driving, id: 3, number: 2, type: 'van', name: 'Flea', trip: { ...driving.trip!, from: 'kiel', to: 'kiel', cargo: 'bread' } };
const lost: PlayerTruck = { ...parked, city: null, place: null, trouble: 'the truck is neither in a city nor on a trip' };

describe('the trucks of a player', () => {
  it('say where they are', () => {
    expect(truckText(parked, name)).toBe('Stands in Kiel');
    expect(truckText(driving, name)).toMatch(/^On the road from Kiel to Brno, with car parts\. Arrives at \d\d:\d\d\.$/);
    expect(truckText({ ...driving, trip: { ...driving.trip!, cargo: null } }, name)).toContain('to Brno, empty.');
    expect(truckText(van, name)).toMatch(/^On the road in and around Kiel, with bread\./);
    expect(truckText(lost, name)).toBe('Nowhere');
  });

  it('fit into one line of the list', () => {
    expect([[parked], [driving], [lost]].map((t) => fleetText(t, name))).toEqual(['Božena in Kiel', 'Božena drives to Brno', 'Božena is nowhere']);
    expect(fleetText([parked, driving], name)).toBe('2 trucks, 1 on the road');
    expect(fleetText([parked, van], name)).toBe('1 truck, 1 van, 1 on the road');
    expect(fleetText([], name)).toBe('No vehicles');
  });
});
