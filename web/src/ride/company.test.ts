import { describe, expect, it } from 'vitest';
import type { Almanac, City, Driver, RoutePoint, Segment, Truck } from '../api';
import { canRideAlong, driverOf, rideOf, weatherAt } from './company';

const stage = (kind: Segment['kind'], startsAt: number, driveFrom: number, driveTo: number, more: Partial<Segment> = {}): Segment => ({ kind, leg: 0, startsAt, endsAt: startsAt + 10, driveFrom, driveTo, ...more });
const leg = (routeId: string) => ({ fromPlace: null, toPlace: null, routeId, meters: 1, loaded: true });
const trip = {
  legs: [leg('to-the-load'), leg('main')], detours: [{ routeId: 'to-the-stop', meters: 1 }],
  segments: [stage('drive', 0, 0, 100), stage('load', 10, 100, 100), stage('drive', 20, 0, 400, { leg: 1 }), stage('drive', 30, 0, 50, { leg: 1, detour: 0 }), stage('rest', 40, 50, 50, { leg: 1, detour: 0 }), stage('drive', 50, 420, 800, { leg: 1 })],
};

describe('riding along with a truck', () => {
  it('follows the truck from road to road', () => {
    expect(rideOf(trip, 5)).toEqual({ routeId: 'to-the-load', driven: 50 });
    expect(rideOf(trip, 25)).toEqual({ routeId: 'main', driven: 200 });
    expect(rideOf(trip, 35)).toEqual({ routeId: 'to-the-stop', driven: 25 });
    expect(rideOf(trip, 45)).toEqual({ routeId: 'to-the-stop', driven: 50 }); // it stands at the stop
    expect(rideOf(trip, 50)).toEqual({ routeId: 'main', driven: 420 });
    expect(rideOf({ legs: [], segments: [] }, 5)).toBeNull();
  });

  it('is possible only between the departure and the arrival', () => {
    const truck = { trip: { departedAt: 100, arrivesAt: 200 } } as Truck;
    expect([99, 100, 199, 200].map((now) => canRideAlong(truck, now))).toEqual([false, true, true, false]);
    expect(canRideAlong({ trip: null }, 150)).toBe(false);
  });

  it('shows the own driver, and always the same stranger in the trucks of others', () => {
    const crew = [{ id: 4, face: 77, age: 51 }] as Driver[];
    const truck = { id: 9, driver: { id: 4, name: 'Otto', readyAt: 0 } };
    expect(driverOf(truck, crew, true)).toMatchObject({ face: 77, age: 51 });
    const stranger = driverOf({ id: 9, driver: null }, crew, false);
    expect(stranger).toEqual(driverOf({ id: 9, driver: null }, [], false));
    expect(stranger.age).toBeGreaterThanOrEqual(28);
    expect(driverOf({ id: 10, driver: null }, crew, false)).not.toEqual(stranger);
    // The driver of the own truck is not loaded yet, or has just been hired.
    expect(driverOf(truck, [], true)).toEqual(stranger);
  });

  it('has the weather of the place where the truck is', () => {
    const cities = [{ id: 'prague', lon: 14.4, lat: 50.1 }, { id: 'hamburg', lon: 10, lat: 53.5 }] as City[];
    const almanac = { regions: [{ cities: ['prague'], today: { kind: 'snow' } }, { cities: ['hamburg'], today: { kind: 'rain' } }] } as unknown as Almanac;
    const road: RoutePoint[] = [[14.4, 50.1, 0], [10, 53.5, 1000]];
    expect(weatherAt(almanac, cities, road, 100)).toEqual({ kind: 'snow' });
    expect(weatherAt(almanac, cities, road, 900)).toEqual({ kind: 'rain' });
    expect(weatherAt(null, cities, road, 0)).toBeUndefined();
  });
});
