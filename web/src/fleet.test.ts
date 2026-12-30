import { describe, expect, it } from 'vitest';
import type { City, Freight, NextLoad, Trip, Truck } from './api';
import { bestTruck, canTake, emptyGoals, endOf, fitOf, isAtLoad, offersByCity, placeOf, rowsOf, trucksOnMap, usableOffers, visibleCities, whereabouts } from './fleet';

const offer = (id: number, from: string, to = 'kiel', expiresAt = 1000) => ({ id, from, to, expiresAt }) as Freight;
const loadTo = (to: string, arrivesAt: number) => ({ freightId: arrivesAt, to, arrivesAt, legs: [{ fromPlace: 'a', toPlace: `${to}-port` }] }) as NextLoad;
const parked = (id: number, cityId: string) => ({ id, cityId, placeId: null, trip: null, next: null }) as unknown as Truck;
const driving = (id: number, to: string, arrivesAt: number, nextTo?: string) =>
  ({ id, cityId: null, placeId: null, trip: { to, arrivesAt, legs: [] as Trip['legs'] } as Trip, next: nextTo ? loadTo(nextTo, arrivesAt + 100) : null }) as Truck;
const full = (truck: Truck, to = 'berlin') => ({ ...truck, afterNext: loadTo(to, 900) }) as Truck;

describe('the cities that a player can see', () => {
  it('are those where a truck stands, or is heading to with this trip or a next load, soonest first', () => {
    const fleet = [full(driving(1, 'berlin', 300, 'rostock'), 'plzen'), driving(2, 'brno', 200), parked(3, 'prague'), parked(4, 'prague')];
    expect([...visibleCities(fleet)]).toEqual(['prague', 'brno', 'berlin', 'rostock', 'plzen']);
  });

  it('are not the goal of a trip that shows it only later, but the one of its next load', () => {
    const later = (t: Truck): Truck => ({ ...t, trip: { ...t.trip!, opensMarket: false } });
    expect([...visibleCities([later(driving(1, 'berlin', 300, 'rostock')), later(driving(2, 'brno', 200)), driving(3, 'plzen', 350)])]).toEqual(['plzen', 'rostock']);
    expect(whereabouts([later(driving(1, 'berlin', 300))])).not.toBe(whereabouts([driving(1, 'berlin', 300)]));
  });

  it('are none without trucks', () => {
    expect(visibleCities([]).size).toBe(0);
  });

  it('show their open offers, and nothing is known about the others', () => {
    const offers = [offer(1, 'prague'), offer(2, 'berlin'), offer(3, 'prague', 'brno', 500)];
    const byCity = offersByCity(offers, ['prague', 'brno'], 500);
    expect(byCity.get('prague')!.map((f) => f.id)).toEqual([1]);
    expect(byCity.get('brno')).toEqual([]);
    expect(byCity.has('berlin')).toBe(false);
  });
});

describe('the cities for an empty trip', () => {
  const city = (id: string, lon: number, lat: number) => ({ id, lon, lat }) as City;
  const cities = [city('berlin', 13.3, 52.4), city('brno', 16.6, 49.2), city('kiel', 10.1, 54.3), city('prague', 14.6, 50.1)];
  const goals = (...fleet: Truck[]) => emptyGoals(cities, fleet).map(({ city, truck }) => `${city.id} ${truck.id}`);

  it('come in the order of their distance, each with the nearest truck', () => {
    expect(goals(parked(1, 'prague'))).toEqual(['brno 1', 'berlin 1', 'kiel 1']);
    expect(goals(parked(1, 'prague'), parked(2, 'berlin'))).toEqual(['brno 1', 'berlin 1', 'prague 2', 'kiel 2']);
  });

  it('are none while everything is on the road', () => {
    expect(goals()).toEqual([]);
  });
});

describe('the place of a truck', () => {
  const to = (toPlace: string | null) => ({ placeId: null, trip: { legs: [{ toPlace: 'load' }, { toPlace }] } }) as unknown as Truck;

  it('is where it stands or where the last leg ends', () => {
    expect(placeOf({ ...parked(1, 'kiel'), placeId: 'port' })).toBe('port');
    expect(placeOf(to('rail'))).toBe('rail');
    expect(placeOf(to(null))).toBeNull();
  });
});

describe('the trucks on the map', () => {
  const of = (companyId: number, truck: Truck) => ({ ...truck, companyId });
  const trucks = [of(8, parked(1, 'prague')), of(7, parked(2, 'prague')), of(8, driving(3, 'brno', 70)), of(7, driving(4, 'kiel', 70))];
  const shown = (withRivals: boolean) => trucksOnMap(trucks, 7, withRivals).map((t) => t.id);

  it('are all of them, or only the own ones', () => {
    expect(shown(true)).toEqual([1, 2, 3, 4]);
    expect(shown(false)).toEqual([2, 4]);
  });

  it('never leave out an own truck, also when there is no other company', () => {
    expect(trucksOnMap(trucks.filter((t) => t.companyId === 7), 7, false).map((t) => t.id)).toEqual([2, 4]);
  });
});

describe('parked trucks on the map', () => {
  const of = (companyId: number, truck: Truck, placeId: string | null = null) => ({ ...truck, companyId, placeId });

  it('stand side by side in each city, and the own ones come first', () => {
    const trucks = [of(8, parked(1, 'prague')), of(7, parked(2, 'prague')), of(8, parked(3, 'kiel')), of(7, driving(4, 'prague', 70)), of(7, parked(5, 'prague'))];
    expect([...rowsOf(trucks, 7, false)]).toEqual([[2, 0], [5, 1], [1, 2], [3, 0]]);
  });

  it('stand side by side only at the same place when the map shows places', () => {
    const trucks = [of(8, parked(1, 'kiel'), 'port'), of(7, parked(2, 'kiel'), 'port'), of(8, parked(3, 'kiel'), 'rail'), of(8, parked(4, 'kiel'))];
    expect([...rowsOf(trucks, 7, true)]).toEqual([[2, 0], [1, 1], [3, 0], [4, 0]]);
    expect([...rowsOf(trucks, 7, false)]).toEqual([[2, 0], [1, 1], [3, 2], [4, 3]]);
  });
});

describe('the reason to ask the server again', () => {
  const on = (id: number, trip: number, to = 'berlin') => ({ ...driving(id, to, 300), trip: { id: trip, to } as Trip });

  it('is every departure and arrival, also when the player sees the same cities as before', () => {
    const steps = [[parked(1, 'berlin'), on(2, 20)], [parked(1, 'berlin'), parked(2, 'berlin')], [parked(1, 'berlin'), on(2, 21)]];
    expect(new Set(steps.map((s) => [...visibleCities(s)].join())).size).toBe(1);
    expect(new Set(steps.map(whereabouts)).size).toBe(3);
  });

  it('is every next load, because each one can show another city', () => {
    const truck = on(2, 20);
    const next = loadTo('kiel', 400);
    expect(new Set([truck, { ...truck, next }, full({ ...truck, next })].map((t) => whereabouts([t]))).size).toBe(3);
  });
});

describe('what a truck can do with a load', () => {
  const load = { freight: offer(1, 'prague') };

  it('takes it now, or after the trip that ends where it waits', () => {
    expect(fitOf(parked(1, 'prague'), load)).toEqual({ kind: 'now' });
    expect(fitOf(driving(1, 'prague', 70), load)).toEqual({ kind: 'next', at: 70 });
  });

  it('cannot take it from another city or on the way to one', () => {
    expect(fitOf(parked(1, 'brno'), load)).toEqual({ kind: 'away', city: 'brno' });
    expect(fitOf(driving(1, 'brno', 70), load)).toEqual({ kind: 'elsewhere', city: 'brno' });
  });

  it('has room for two next loads, and the second one starts where the first one ends', () => {
    expect(fitOf(driving(1, 'berlin', 70, 'prague'), load)).toEqual({ kind: 'next', at: 170 });
    expect(fitOf(full(driving(1, 'berlin', 70, 'kiel'), 'prague'), load)).toEqual({ kind: 'taken' });
    expect(endOf(full(driving(1, 'berlin', 70, 'kiel'), 'prague'))).toEqual({ city: 'prague', place: 'prague-port', at: 900 });
  });

  it('works with a server that knows only one next load', () => {
    const old = { ...driving(1, 'berlin', 70, 'prague'), afterNext: undefined } as Truck;
    expect(fitOf(old, load)).toEqual({ kind: 'next', at: 170 });
  });

  it('drives empty only from where it stands, and only to another city', () => {
    expect(fitOf(parked(1, 'prague'), { to: 'brno' })).toEqual({ kind: 'now' });
    expect(fitOf(parked(1, 'prague'), { to: 'prague' })).toEqual({ kind: 'there' });
    expect(fitOf(driving(1, 'prague', 70), { to: 'brno' })).toEqual({ kind: 'onRoad', until: 70 });
  });
});

describe('trucks and vans', () => {
  const of = (type: Truck['type'], truck: Truck) => ({ ...truck, type });
  const small = { ...offer(1, 'prague', 'prague'), vehicle: 'van' } as Freight;
  const large = { ...offer(2, 'prague'), vehicle: 'truck' } as Freight;

  it('take only the loads that are for them', () => {
    expect(fitOf(of('truck', parked(1, 'prague')), { freight: small })).toEqual({ kind: 'wrongType', needs: 'van' });
    expect(fitOf(of('van', parked(1, 'prague')), { freight: small })).toEqual({ kind: 'now' });
    expect(fitOf(of('van', parked(1, 'prague')), { to: 'kiel' })).toEqual({ kind: 'now' });
  });

  it('are never suggested for the wrong load while the fleet has a right one', () => {
    const fleet = [of('truck', parked(1, 'prague')), of('van', full(driving(2, 'brno', 70, 'kiel')))];
    expect(bestTruck(fleet, { freight: small })?.id).toBe(2);
    expect(bestTruck(fleet, { freight: large })?.id).toBe(1);
  });

  it('decide which loads of a city the player can use', () => {
    const byCity = new Map([['prague', [small, large]], ['brno', [{ ...large, from: 'brno' }]]]);
    const usable = usableOffers(byCity, [of('truck', parked(1, 'brno')), of('van', driving(2, 'prague', 70))]);
    expect([...usable].map(([city, offers]) => [city, offers.map((f) => f.id)])).toEqual([['prague', [1, 2]], ['brno', [2]]]);
    expect([...usableOffers(byCity, [of('van', driving(2, 'prague', 70, 'brno'))]).values()].flat()).toEqual([]);
  });

  it('differ when a load waits in another city: only a truck drives there empty', () => {
    const load = { freight: { ...large, vehicle: 'truck' } as Freight };
    expect(fitOf(of('truck', parked(1, 'brno')), load)).toEqual({ kind: 'now', emptyFrom: 'brno' });
    expect(fitOf(of('truck', driving(1, 'kiel', 70, 'brno')), load)).toEqual({ kind: 'next', at: 170, emptyFrom: 'brno' });
    expect(fitOf(of('van', parked(1, 'brno')), { freight: small })).toEqual({ kind: 'away', city: 'brno' });
    expect(fitOf(of('van', driving(1, 'prague', 70, 'brno')), { freight: small })).toEqual({ kind: 'elsewhere', city: 'brno' });
  });

  it('are suggested from the city of the load first, even if they arrive there later', () => {
    const order = { freight: large };
    const best = (...fleet: Truck[]) => bestTruck(fleet.map((t) => of('truck', t)), order)?.id;
    expect(best(parked(1, 'brno'), driving(2, 'prague', 900))).toBe(2);
    expect(best(driving(1, 'brno', 50), parked(2, 'kiel'))).toBe(2);
    expect(best(full(driving(1, 'prague', 50, 'kiel'), 'prague'), driving(2, 'brno', 900))).toBe(2);
  });
});

describe('the suggested truck', () => {
  const load = { freight: offer(1, 'prague') };
  const best = (...fleet: Truck[]) => bestTruck(fleet, load)?.id;

  it('is the one that can start soonest', () => {
    expect(best(driving(1, 'prague', 90), driving(2, 'prague', 60), parked(3, 'brno'))).toBe(2);
    expect(best(driving(1, 'prague', 90), parked(2, 'prague'))).toBe(2);
    expect(best(full(driving(1, 'prague', 10, 'kiel')), parked(2, 'brno'))).toBe(2);
  });

  it('is the one at the load, if several are in the city', () => {
    const at = (truck: Truck, placeId: string) => ({ ...truck, placeId });
    const order = { freight: { ...offer(1, 'prague'), fromPlace: 'port' } };
    expect(bestTruck([at(parked(1, 'prague'), 'rail'), at(parked(2, 'prague'), 'port')], order)?.id).toBe(2);
    expect(isAtLoad(at(parked(1, 'prague'), 'rail'), order)).toBe(false);
  });

  it('exists even if none can take the load, so that the plan can say why', () => {
    const only = full(driving(1, 'prague', 10, 'kiel'));
    expect(best(only)).toBe(1);
    expect(canTake(fitOf(only, load))).toBe(false);
    expect(best()).toBeUndefined();
  });
});

describe('a vehicle without a driver', () => {
  const alone = { ...parked(1, 'prague'), own: {}, driver: null } as Truck;

  it('cannot take a load, but one with a driver can', () => {
    expect(fitOf(alone, { freight: offer(1, 'prague') })).toEqual({ kind: 'noDriver' });
    expect(fitOf(alone, { to: 'berlin' })).toEqual({ kind: 'noDriver' });
    expect(fitOf({ ...alone, driver: { id: 1, name: 'Marta', readyAt: 0 } }, { to: 'berlin' })).toEqual({ kind: 'now' });
    expect(canTake({ kind: 'noDriver' })).toBe(false);
  });

  it('is proposed only when no other one can go', () => {
    const other = { ...parked(2, 'brno'), own: {}, driver: { id: 1, name: 'Marta', readyAt: 0 } } as Truck;
    expect(bestTruck([alone, other], { freight: offer(1, 'prague') })!.id).toBe(2);
  });
});
