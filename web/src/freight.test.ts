import { describe, expect, it } from 'vitest';
import type { Freight, Quote } from './api';
import { cargoName, payPerKm, sortFreight, waitingByCity, warnings, whyLoss } from './freight';

const offer = (id: number, from: string, to: string, km: number, euros: number): Freight =>
  ({ id, from, to, cargo: 'steel', tonnes: 20, reward: euros * 100, meters: km * 1000, routeId: null, expiresAt: 0, dueAt: 0 });

const kiel = offer(1, 'prague', 'kiel', 700, 1050); // 1.50 per km
const plzen = offer(2, 'prague', 'plzen', 100, 200); // 2.00 per km
const brno = offer(3, 'prague', 'brno', 200, 360); // 1.80 per km
const names: Record<string, string> = { kiel: 'Kiel', plzen: 'Plzeň', brno: 'Brno' };
const sorted = (offers: Freight[], by: Parameters<typeof sortFreight>[1]) => sortFreight(offers, by, (id) => names[id]!).map((f) => f.id);

describe('the freight list', () => {
  it('knows the pay per kilometre in cents', () => {
    expect(payPerKm(kiel)).toBeCloseTo(150);
  });

  it('puts the best offers first', () => {
    const offers = [kiel, plzen, brno];
    expect(sorted(offers, 'perKm')).toEqual([2, 3, 1]);
    expect(sorted(offers, 'pay')).toEqual([1, 3, 2]);
    expect(sorted(offers, 'distance')).toEqual([2, 3, 1]);
    expect(sorted(offers, 'destination')).toEqual([3, 1, 2]);
    expect(offers).toEqual([kiel, plzen, brno]);
  });

  it('orders equal offers by pay per kilometre', () => {
    const better = offer(4, 'prague', 'kiel', 700, 1200);
    expect(sorted([kiel, better], 'destination')).toEqual([4, 1]);
    expect(sorted([kiel, better], 'distance')).toEqual([4, 1]);
  });

  it('counts what waits in each city', () => {
    const cities = waitingByCity([kiel, plzen, offer(5, 'kiel', 'prague', 700, 1400)]);
    expect(cities.get('prague')).toEqual({ count: 2, best: 200 });
    expect(cities.get('kiel')).toEqual({ count: 1, best: 200 });
    expect(cities.has('brno')).toBe(false);
  });

  it('writes cargo in plain words', () => {
    expect(['steel', 'car_parts'].map(cargoName)).toEqual(['Steel', 'Car parts']);
  });
});

describe('warnings before sending', () => {
  const quote = (penalty: number, profit: number) => ({ penalty, profit }) as Quote;

  it('stays quiet when a trip is on time and earns money', () => {
    expect(warnings(quote(0, 40_000), false)).toEqual([]);
  });

  it('tells about lateness and losses, both when both happen', () => {
    expect(warnings(quote(20_800, 5_000), false)).toEqual(['This delivery will be late, so the customer pays €208 less.']);
    expect(warnings(quote(0, -5_000), false)).toEqual(['You lose €50 on this trip.']);
    expect(warnings(quote(20_800, -5_000), false)).toHaveLength(2);
  });

  it('says that empty trips are not paid', () => {
    expect(warnings(quote(0, -43_600), true)).toEqual(['Nobody pays for an empty trip.']);
  });
});

describe('the reason for a loss', () => {
  const trip = (profit: number, penalty = 0, reward: number | null = 100_000) => whyLoss({ profit, penalty, reward });

  it('says nothing about trips that earned money', () => {
    expect(trip(5_000, 20_000)).toBeNull();
    expect(trip(0)).toBeNull();
  });

  it('blames the penalty only if the trip would have earned money without it', () => {
    expect(trip(-5_000, 20_000)).toContain('On time, this trip would have earned €150.');
    expect(trip(-25_000, 20_000)).toContain('paid less than the trip cost, and');
    expect(trip(-25_000)).toBe('The customer paid less than the trip cost.');
  });

  it('explains empty trips', () => {
    expect(trip(-12_000, 0, null)).toContain('Nobody pays for an empty trip');
  });
});
