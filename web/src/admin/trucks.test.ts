import { describe, expect, it } from 'vitest';
import type { PlayerTruck } from './api';
import { fleetText, truckText } from './trucks';

const name = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
const parked: PlayerTruck = { id: 1, number: 1, city: 'kiel', place: 'kiel-east', trip: null, hasNext: false, trouble: null };
const driving: PlayerTruck = { ...parked, id: 2, city: null, place: null, trip: { from: 'kiel', to: 'brno', fromPlace: null, toPlace: null, cargo: 'car_parts', arrivesAt: Date.now() } };
const lost: PlayerTruck = { ...parked, city: null, place: null, trouble: 'the truck is neither in a city nor on a trip' };

describe('the trucks of a player', () => {
  it('say where they are', () => {
    expect(truckText(parked, name)).toBe('Stands in Kiel');
    expect(truckText(driving, name)).toMatch(/^On the road from Kiel to Brno, with car parts\. Arrives at \d\d:\d\d\.$/);
    expect(truckText({ ...driving, trip: { ...driving.trip!, cargo: null } }, name)).toContain('to Brno, empty.');
    expect(truckText(lost, name)).toBe('Nowhere');
  });

  it('fit into one line of the list', () => {
    expect([[parked], [driving], [lost]].map((t) => fleetText(t, name))).toEqual(['Truck in Kiel', 'Truck drives to Brno', 'Truck is nowhere']);
    expect(fleetText([parked, driving], name)).toBe('2 trucks, 1 on the road');
    expect(fleetText([], name)).toBe('0 trucks, 0 on the road');
  });
});
