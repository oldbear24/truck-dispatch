import { describe, expect, it } from 'vitest';
import type { Almanac, City, Driver, RoutePoint, ServiceTruck, Trailer, Truck } from '../api';
import { canRideAlong, driverOf, expectedAt, hasRide, helpOf, isSameWay, leavesOf, pulledAt, weatherAt, withHelp } from './company';
import type { RideStage } from './stages';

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
    // The link is also there for a truck that rests beside the road, but not for one in a city.
    const at = (routeId: string | null) => ({ routeId }) as unknown as NonNullable<Truck['at']>;
    expect([hasRide({ trip: null, at: at('r1') }, 150), hasRide({ trip: null, at: at(null) }, 150), hasRide({ trip: null, at: null }, 150)]).toEqual([true, false, false]);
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

  it('shows what is behind the truck, with its cargo, at the right moment', () => {
    const segments = [{ kind: 'swap', startsAt: 0, endsAt: 100 }, { kind: 'load', startsAt: 200, endsAt: 300 }, { kind: 'drive', startsAt: 300, endsAt: 800 }, { kind: 'unload', startsAt: 800, endsAt: 900 }];
    const truck = { trailer: 'tipper', trip: { cargo: 'coal', segments, trailer: { leaves: 11 } } } as unknown as Truck;
    const leaves = leavesOf(truck, [{ id: 11, kind: 'curtain' }] as Trailer[], true);
    const at = (now: number) => { const v = pulledAt(truck, { model: 'bozena' }, leaves, now); return v && [v.model, v.cargo]; };
    expect([at(10), at(60), at(400), at(890)]).toEqual([['curtain', undefined], ['tipper', undefined], ['tipper', 'coal'], ['tipper', undefined]]);
    expect([leavesOf(truck, [], true), leavesOf({ trip: null }, [], true)]).toEqual(['curtain', null]);
    // Nobody knows which one another company leaves there.
    expect(leavesOf(truck, null, false)).toBe('curtain');
    expect(pulledAt({ trip: null, trailer: null }, { model: 'bozena' }, null, 0)).toBeNull();
    // A server from before trailers: a normal one, and none for a van.
    expect(pulledAt({ trip: null }, { model: 'bozena' }, null, 0)?.model).toBe('curtain');
    expect(pulledAt({ trip: null }, { model: 'flea' }, null, 0)).toBeNull();
  });

  it('has the number plate of the trailer, and nobody knows that of one that stays behind', () => {
    const plate = { country: 'CZ', text: '1A2 3456' };
    const truck = { trailer: 'tipper', trailerPlate: plate, trip: { segments: [{ kind: 'swap', startsAt: 0, endsAt: 100 }] } } as unknown as Truck;
    const at = (now: number) => pulledAt(truck, { model: 'bozena', plate: { country: 'DE', text: 'M TD 1' } }, 'curtain', now)?.plate;
    expect([at(10), at(60), at(400)]).toEqual([undefined, plate, plate]);
  });

  it('has the weather of the place where the truck is', () => {
    const cities = [{ id: 'prague', lon: 14.4, lat: 50.1 }, { id: 'hamburg', lon: 10, lat: 53.5 }] as City[];
    const almanac = { regions: [{ cities: ['prague'], today: { kind: 'snow' } }, { cities: ['hamburg'], today: { kind: 'rain' } }] } as unknown as Almanac;
    expect(weatherAt(almanac, cities, [14, 50.4])).toEqual({ kind: 'snow' });
    expect(weatherAt(almanac, cities, [10.4, 53])).toEqual({ kind: 'rain' });
    expect(weatherAt(null, cities, [14, 50.4])).toBeUndefined();
    const soon = { ...almanac, regions: almanac.regions.map((r) => ({ ...r, forecast: [{ kind: 'storm' }, { kind: 'clear' }] })) } as unknown as typeof almanac;
    expect(expectedAt(soon, cities, [14, 50.4])).toBe('storm');
    expect(expectedAt(almanac, cities, [14, 50.4])).toBeUndefined();
    expect(weatherAt(almanac, cities, undefined)).toBeUndefined();
  });
});

describe('the service truck that comes', () => {
  const job = { truckId: 7, thereAt: 500, readyAt: 800 };
  const helpers = [{ id: 1, companyId: 3, companyName: 'Green Wheels', name: 'Lucy', job }, { id: 2, companyId: 1, companyName: 'Novak', name: 'Helper', job: null }] as unknown as ServiceTruck[];
  const yards = [{ companyId: 3, colours: ['#5fa23f', '#f3e6c3'] as [string, string] }];

  it('is known by the vehicle for which it works, and wears the colours of its company', () => {
    expect(helpOf({ id: 7, companyId: 1 }, helpers, yards)).toEqual({ look: { kind: 'neighbour', name: 'Lucy', sign: 'Green Wheels', colours: ['#5fa23f', '#f3e6c3'] }, thereAt: 500, readyAt: 800 });
    expect(helpOf({ id: 7, companyId: 3 }, helpers, null)?.look).toEqual({ kind: 'own', name: 'Lucy', sign: 'Green Wheels' });
    expect(helpOf({ id: 8, companyId: 1 }, helpers, yards)).toBeNull();
    const plate = { country: 'AT', text: 'W 12345 A' };
    expect(helpOf({ id: 7, companyId: 1 }, helpers.map((h) => ({ ...h, plate })), yards)?.look.plate).toEqual(plate);
  });

  it('is there when the server says so, and only at the stop where it is needed', () => {
    const stages = [{ kind: 'repair', startsAt: 0, endsAt: 90, helpAt: 50 }, { kind: 'driving', startsAt: 90, endsAt: 400 }, { kind: 'repair', startsAt: 400, endsAt: 800, helpAt: 700 }] as RideStage[];
    const [first, , last] = withHelp(stages, helpOf({ id: 7, companyId: 1 }, helpers, yards));
    expect([first, last]).toMatchObject([{ helpAt: 50 }, { helpAt: 500, help: { kind: 'neighbour' } }]);
    expect(first!.help).toBeUndefined();
    expect(withHelp(stages, null)).toBe(stages);
  });
});
