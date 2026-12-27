import { describe, expect, it } from 'vitest';
import type { Freight, NextLoad, Trip, Truck } from './api';
import { bestTruck, canTake, fitOf, offersByCity, visibleCities } from './fleet';

const offer = (id: number, from: string, to = 'kiel', expiresAt = 1000) => ({ id, from, to, expiresAt }) as Freight;
const parked = (id: number, cityId: string) => ({ id, cityId, trip: null, next: null }) as Truck;
const driving = (id: number, to: string, arrivesAt: number, nextTo?: string) =>
  ({ id, cityId: null, trip: { to, arrivesAt } as Trip, next: nextTo ? ({ from: to, to: nextTo } as NextLoad) : null }) as Truck;

describe('the cities that a player can see', () => {
  it('are those where a truck stands or is heading to, soonest first', () => {
    const fleet = [driving(1, 'berlin', 300, 'rostock'), driving(2, 'brno', 200), parked(3, 'prague'), parked(4, 'prague')];
    expect([...visibleCities(fleet)]).toEqual(['prague', 'brno', 'berlin']);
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

  it('has room for one next load only', () => {
    expect(fitOf(driving(1, 'prague', 70, 'kiel'), load)).toEqual({ kind: 'taken', to: 'kiel' });
  });

  it('drives empty only from where it stands, and only to another city', () => {
    expect(fitOf(parked(1, 'prague'), { to: 'brno' })).toEqual({ kind: 'now' });
    expect(fitOf(parked(1, 'prague'), { to: 'prague' })).toEqual({ kind: 'there' });
    expect(fitOf(driving(1, 'prague', 70), { to: 'brno' })).toEqual({ kind: 'onRoad', until: 70 });
  });
});

describe('the suggested truck', () => {
  const load = { freight: offer(1, 'prague') };
  const best = (...fleet: Truck[]) => bestTruck(fleet, load)?.id;

  it('is the one that can start soonest', () => {
    expect(best(driving(1, 'prague', 90), driving(2, 'prague', 60), parked(3, 'brno'))).toBe(2);
    expect(best(driving(1, 'prague', 90), parked(2, 'prague'))).toBe(2);
    expect(best(driving(1, 'prague', 10, 'kiel'), parked(2, 'brno'))).toBe(2);
  });

  it('exists even if none can take the load, so that the plan can say why', () => {
    const only = driving(1, 'prague', 10, 'kiel');
    expect(best(only)).toBe(1);
    expect(canTake(fitOf(only, load))).toBe(false);
    expect(best()).toBeUndefined();
  });
});
