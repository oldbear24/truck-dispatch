import { expect, it } from 'vitest';
import type { Truck } from './api';
import { firstType, typesOf } from './vehicles';

const parked = (type: Truck['type']) => ({ type, trip: null, next: null }) as Truck;
const driving = (type: Truck['type'], isBooked = false) => ({ type, trip: {}, next: isBooked ? {} : null }) as Truck;

it('finds the types of a fleet in their usual order', () => {
  expect(typesOf([parked('van'), driving('truck'), parked('van')])).toEqual(['truck', 'van']);
  expect(typesOf([])).toEqual([]);
});

it('begins with the loads that somebody waits for', () => {
  expect(firstType([parked('truck'), parked('van')])).toBe('truck');
  expect(firstType([driving('truck'), parked('van')])).toBe('van');
  expect(firstType([driving('truck', true), driving('van')])).toBe('van');
  expect(firstType([driving('truck', true), driving('van', true)])).toBe('truck');
  expect(firstType([])).toBe('truck');
});
