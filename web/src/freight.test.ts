import { describe, expect, it } from 'vitest';
import type { Freight, Quote } from './api';
import { cargoName, costLines, goodsText, payPerKm, sortFreight, warnings, whyLoss } from './freight';

const offer = (id: number, from: string, to: string, km: number, euros: number): Freight =>
  ({ id, vehicle: 'truck', from, to, fromPlace: `${from}-port`, toPlace: `${to}-rail`, cargo: 'steel', tonnes: 20, reward: euros * 100, meters: km * 1000, routeId: null, expiresAt: 0, dueAt: 0 });

const kiel = offer(1, 'prague', 'kiel', 700, 1050); // 1.50 per km
const plzen = offer(2, 'prague', 'plzen', 100, 200); // 2.00 per km
const brno = offer(3, 'prague', 'brno', 200, 360); // 1.80 per km
const names: Record<string, string> = { kiel: 'Kiel', plzen: 'Plzeň', brno: 'Brno' };
const sorted = (offers: Freight[], by: Parameters<typeof sortFreight>[1]) => sortFreight(offers, by, (f) => names[f.to]!).map((f) => f.id);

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

  it('writes cargo in plain words', () => {
    expect(['steel', 'car_parts'].map(cargoName)).toEqual(['Steel', 'Car parts']);
    expect(['small_parcels', 'flowers', 'bread', 'medicine', 'tools', 'spare_parts', 'ship_supplies'].map(cargoName))
      .toEqual(['Small parcels', 'Flowers', 'Bread', 'Medicine', 'Tools', 'Spare parts', 'Ship supplies']);
  });

  it('has small loads in kilograms', () => {
    expect([goodsText('bread', 0.35), goodsText('tools', 0.05), goodsText('spare_parts', 1), goodsText('steel', 24)]).toEqual(['Bread, 350 kg', 'Tools, 50 kg', 'Spare parts, 1 t', 'Steel, 24 t']);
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

it('names the dispatcher only among the costs of loads that they have booked', () => {
  const costs = { fuel: 100, tolls: 0, wages: 200, upkeep: 300 };
  const text = (more: object) => costLines({ ...costs, ...more }).map((l) => `${l.name} ${l.cents}`);
  const own = ['Fuel 100', 'Tolls 0', 'Wages 200', 'Maintenance 300'];
  expect([text({}), text({ dispatcher: 0, service: 0 })]).toEqual([own, own]);
  expect(text({ service: 12_000 })).toEqual([...own, 'Service truck 12000']);
  expect(text({ dispatcher: 5_000 })).toEqual([...own, 'Dispatcher 5000']);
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
