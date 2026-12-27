import { describe, expect, it } from 'vitest';
import type { Offered } from '../api';
import { about, againstOwn, dueNow, factsOf, leaseText, realTime } from './words';

const model = (id: string, price: number, litresPer100Km: number, upkeepPerKm: number, o: Partial<Offered> = {}) =>
  ({ id, type: 'truck', price, isUsed: false, lease: null, litresPer100Km, upkeepPerKm, ...o }) as Offered;
const old = model('bozena', 2_000_000, 30, 5, { isUsed: true });
const regional = model('regional', 4_800_000, 27.5, 4, { lease: { deposit: 300_000, payment: 45_000, everyDays: 7 } });
const longhaul = model('longhaul', 7_200_000, 25, 4);
const van = model('van', 1_900_000, 10, 3, { type: 'van' });
const all = [old, regional, longhaul, van];

describe('what the dealer says', () => {
  it('praises only the best, and tells how far away the others are', () => {
    expect(factsOf(old, all)).toEqual([
      { isGood: true, text: 'No other truck here costs less.' },
      { isGood: false, text: 'Needs 5 l more for 100 km than the most economical truck.' },
      { isGood: false, text: 'Its upkeep costs €10.00 more for 1,000 km than the best truck.' },
    ]);
    expect(factsOf(longhaul, all)).toEqual([
      { isGood: true, text: 'No other truck here needs less diesel.' },
    ]);
    expect(factsOf(regional, all)).toEqual([
      { isGood: true, text: 'No other new truck here costs less.' },
      { isGood: false, text: 'Needs 2.5 l more for 100 km than the most economical truck.' },
    ]);
  });

  it('is nothing about the only model of its type', () => {
    expect(factsOf(van, all)).toEqual([]);
  });

  it('compares with what the player has', () => {
    expect(againstOwn(regional, old, 'Božena')).toBe('Next to Božena: 2.5 l less diesel for 100 km and €10.00 less upkeep for 1,000 km.');
    expect(againstOwn(old, regional, 'Rosie')).toBe('Next to Rosie: 2.5 l more diesel for 100 km and €10.00 more upkeep for 1,000 km.');
    expect(againstOwn({ ...regional, id: 'heavy' }, regional, 'Rosie')).toBe('Drives as cheaply as Rosie.');
    expect([againstOwn(old, old, 'Božena'), againstOwn(van, old, 'Božena'), againstOwn(old, undefined, '')]).toEqual([null, null, null]);
  });

  it('says honestly when leasing gets more expensive', () => {
    expect(leaseText(regional, 4)).toMatch(/^After 107 payments, in about 6 months, leasing has cost as much as buying/);
    expect(leaseText(old, 4)).toBeNull();
  });
});

it('counts game days in real time', () => {
  expect(about(realTime(7, 4))).toBe('42 h');
  expect(about(realTime(16, 4))).toBe('4 days');
  expect(about(realTime(1, 4))).toBe('6 h');
  expect(about(realTime(2 / 24, 4))).toBe('30 min');
  expect(about(realTime(8 / 24, 4))).toBe('2 h');
});

it('takes the deposit and the first payment for a lease', () => {
  expect(dueNow(regional, 'buy')).toBe(4_800_000);
  expect(dueNow(regional, 'lease')).toBe(345_000);
});
