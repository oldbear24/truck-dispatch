import { describe, expect, it } from 'vitest';
import type { Segment, Trip, Truck } from '../api';
import { spotOf, stayOf } from './spotOf';

const stop = { id: 'n1', kind: 'parking', name: '', near: 'Brno', fuel: false, lon: 16, lat: 49 } as const;
const step = (kind: Segment['kind'], leg: number, startsAt: number, driveFrom: number, driveTo = driveFrom, more: Partial<Segment> = {}): Segment => ({ kind, leg, startsAt, endsAt: startsAt + 10, driveFrom, driveTo, ...more });
const trip = {
  legs: [{ fromPlace: 'a', toPlace: 'b', routeId: '1', meters: 1, loaded: false }, { fromPlace: 'b', toPlace: 'c', routeId: '2', meters: 1, loaded: true }],
  segments: [step('drive', 0, 0, 0, 5), step('load', 1, 10, 0), step('drive', 1, 20, 0, 5), step('rest', 1, 30, 5, 5, { stop }), step('break', 1, 40, 5), step('drive', 1, 50, 5, 9), step('unload', 1, 60, 9)],
} as unknown as Trip;
const truck = (more: Partial<Truck>) => ({ trip: null, at: null, placeId: null, ...more }) as Truck;

describe('where a vehicle stands', () => {
  it('is its place to load, its stop, or nowhere on the road', () => {
    expect([5, 15, 25, 35, 45, 55, 65].map((now) => spotOf(truck({ trip, placeId: 'a' }), now))).toEqual([null, 'b', null, 'n1', null, null, 'c']);
  });
  it('is the place at the end of an empty drive when it loads there', () => {
    const early = { ...trip, segments: [step('drive', 0, 0, 0, 5), step('load', 0, 10, 5)] } as Trip;
    expect(spotOf(truck({ trip: early }), 15)).toBe('b');
  });
  it('says how long it is there and how long it stays, over several stages', () => {
    const both = { ...trip, segments: [step('drive', 0, 0, 0, 5), step('load', 1, 10, 0), step('rest', 1, 20, 0, 0, { stop: { ...stop, id: 'b' } }), step('drive', 1, 30, 0, 9), step('unload', 1, 40, 9)] } as Trip;
    expect(stayOf(truck({ trip: both }), 13)).toEqual({ spot: 'b', since: 3, left: 17 });
    expect(stayOf(truck({ trip: both }), 25)).toEqual({ spot: 'b', since: 15, left: 5 });
    // After the trip, it stands where it has unloaded.
    expect(stayOf(truck({ trip: both }), 45)).toEqual({ spot: 'c', since: 5, left: Infinity });
    // Before the trip, it was at its place already.
    expect(stayOf(truck({ trip: { ...trip, segments: [step('load', 1, 0, 0), step('drive', 1, 10, 0, 9)] } as Trip }), 5)).toEqual({ spot: 'b', since: Infinity, left: 5 });
  });
  it('is its place in the city or the stop where it was stopped', () => {
    expect(spotOf(truck({ placeId: 'a' }), 0)).toBe('a');
    expect(spotOf(truck({ at: { stop, since: 0 } as unknown as Truck['at'], placeId: 'a' }), 0)).toBe('n1');
    expect(spotOf(truck({}), 0)).toBeNull();
  });
});
