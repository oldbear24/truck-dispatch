import { describe, expect, it } from 'vitest';
import type { Almanac, City, Driver, RoutePoint, Truck } from '../api';
import { canRideAlong, driverOf, isSameWay, weatherAt } from './company';

describe('riding along with a truck', () => {
  it('goes on while the road stays the same', () => {
    const way: RoutePoint[] = [[14.4, 50.1, 0], [14.5, 50.2, 60]];
    expect(isSameWay(way, way.map((p): RoutePoint => [...p]))).toBe(true);
    expect(isSameWay(way, [...way, [14.6, 50.3, 90]])).toBe(false);
    expect(isSameWay(way, [way[0]!, [14.5, 50.21, 60]])).toBe(false);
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
    expect(weatherAt(almanac, cities, [14, 50.4])).toEqual({ kind: 'snow' });
    expect(weatherAt(almanac, cities, [10.4, 53])).toEqual({ kind: 'rain' });
    expect(weatherAt(null, cities, [14, 50.4])).toBeUndefined();
    expect(weatherAt(almanac, cities, undefined)).toBeUndefined();
  });
});
