import { describe, expect, it } from 'vitest';
import type { WeatherKind } from '../api';
import { cruise } from '../lines/flight';
import { skyOf } from '../sky/sky';
import { deckOf, isAbove, mistAt } from './clouds';

const deck = (kind: WeatherKind, hour = 13) => deckOf(skyOf({ kind }, hour));

describe('the cover that a plane flies through', () => {
  it('is there when it is grey or rains, and not on a sunny day or in fog', () => {
    for (const kind of ['clouds', 'rain', 'snow', 'storm'] as const) expect(deck(kind), kind).not.toBeNull();
    for (const kind of ['clear', 'heat', 'fog'] as const) expect(deck(kind), kind).toBeNull();
    expect(deck('rain')!.isGrey).toBe(true);
    expect(deck('clouds')!.isGrey).toBe(false);
  });
  it('lies between the land and the height at which planes fly, so that each of them comes into the sun', () => {
    for (const kind of ['clouds', 'rain', 'snow', 'storm'] as const) {
      const { from, to } = deck(kind)!;
      expect(from).toBeGreaterThan(300);
      expect(to + 130).toBeLessThan(cruise);
      expect(isAbove(deck(kind), cruise)).toBe(true);
      expect(isAbove(deck(kind), 20)).toBe(false);
    }
  });
  it('has mist inside, and none on the land or above it', () => {
    const d = deck('rain')!;
    expect(mistAt(d, 0)).toBe(0);
    expect(mistAt(d, cruise)).toBe(0);
    expect(mistAt(d, (d.from + d.to) / 2)).toBe(1);
    expect(mistAt(null, 800)).toBe(0);
    // It comes slowly.
    for (let high = 0; high < cruise; high += 5) expect(Math.abs(mistAt(d, high + 5) - mistAt(d, high))).toBeLessThan(0.05);
  });
});
