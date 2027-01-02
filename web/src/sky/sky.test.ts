import { describe, expect, it } from 'vitest';
import type { WeatherKind } from '../api';
import type { Season } from '../yard/outside';
import { blows, coverOf, levels, luckOf, skyOf, windAt } from './sky';

const kinds: WeatherKind[] = ['clear', 'clouds', 'rain', 'storm', 'heat', 'fog', 'frost', 'snow'];
const seasons: Season[] = ['spring', 'summer', 'autumn', 'winter'];

describe('the clouds', () => {
  it('follow the weather of the day', () => {
    expect(coverOf(skyOf({ kind: 'clouds' }, 13), 'stratocumulus')).toBeGreaterThan(0.5);
    expect(coverOf(skyOf({ kind: 'rain' }, 13), 'stratus')).toBeGreaterThan(0.9);
    expect(coverOf(skyOf({ kind: 'storm' }, 13), 'cumulonimbus')).toBe(1);
    expect(coverOf(skyOf({ kind: 'clear' }, 13), 'stratus')).toBe(0);
  });
  it('grow as white heaps on a sunny day, and are gone at night', () => {
    const at = (hour: number, season: Season = 'summer') => coverOf(skyOf({ kind: 'clear', season }, hour), 'cumulus');
    expect(at(6)).toBe(0);
    expect(at(11)).toBeGreaterThan(at(9.5));
    expect(at(14)).toBeGreaterThan(at(11));
    expect(at(14)).toBeGreaterThan(at(14, 'winter') * 2);
    expect(at(22.5)).toBe(0);
  });
  it('are thin and high before a day of rain', () => {
    const thin = (next: WeatherKind) => coverOf(skyOf({ kind: 'clear', next }, 12), 'cirrus');
    expect(thin('rain')).toBeGreaterThan(thin('clear') * 2);
  });
  it('lie where they belong, and never jump in the day', () => {
    for (const kind of kinds) for (const season of seasons) for (let m = 0; m < 24 * 60; m += 10) {
      const [now, soon] = [skyOf({ kind, season }, m / 60), skyOf({ kind, season }, ((m + 10) / 60) % 24)];
      for (const layer of now.layers) {
        expect(layer.top, `${kind} ${layer.kind}`).toBeGreaterThan(layer.base);
        expect(layer.cover).toBeLessThanOrEqual(1);
        if (layer.kind === 'cirrus') expect(layer.base).toBeGreaterThan(6000);
        if (layer.kind === 'stratocumulus') expect(layer.top).toBeLessThan(2500);
        expect(Math.abs(layer.cover - coverOf(soon, layer.kind)), `${kind} ${layer.kind} at ${m / 60}`).toBeLessThan(0.1);
      }
    }
  });
});

describe('the wind', () => {
  it('is stronger the higher one is, and turns to the right', () => {
    for (const kind of kinds) {
      const { winds } = skyOf({ kind, luck: [0.3, 0.8] }, 12);
      expect(winds.ground.kmh).toBeLessThan(winds.middle.kmh);
      expect(winds.middle.kmh).toBeLessThan(winds.high.kmh);
      expect((winds.high.from - winds.ground.from + 360) % 360).toBeCloseTo(50);
    }
  });
  it('mostly comes from the west, and blows to the east then', () => {
    const { winds } = skyOf({ kind: 'clear' }, 12);
    expect(winds.middle.from).toBe(270);
    const [x, z] = blows(winds.middle);
    expect(x).toBeCloseTo(1);
    expect(z).toBeCloseTo(0);
  });
  it('is known at every height', () => {
    const sky = skyOf({ kind: 'clouds', luck: [0.9, 0.5] }, 12);
    expect(windAt(sky, levels.middle).kmh).toBeCloseTo(sky.winds.middle.kmh);
    expect(windAt(sky, 20_000).kmh).toBeCloseTo(sky.winds.high.kmh);
    const between = windAt(sky, 1500);
    expect(between.kmh).toBeGreaterThan(sky.winds.ground.kmh);
    expect(between.kmh).toBeLessThan(sky.winds.middle.kmh);
    // Also over north, it turns the short way.
    const north = { layers: [], winds: { ground: { from: 350, kmh: 10 }, middle: { from: 10, kmh: 20 }, high: { from: 20, kmh: 30 } } };
    expect(windAt(north, 1500).from).toBeCloseTo(0);
  });

  it('has more wind over the open sea than over land, by day and by night', () => {
    for (const kind of ['clear', 'clouds', 'rain', 'storm', 'heat', 'fog', 'frost', 'snow'] as const) for (const hour of [0, 6, 12, 18]) {
      const { winds } = skyOf({ kind }, hour);
      expect(winds.sea.kmh).toBeGreaterThan(winds.ground.kmh);
      expect(winds.sea.kmh).toBeCloseTo(winds.middle.kmh * 0.75);
      expect(winds.sea.from).toBe(winds.ground.from);
    }
  });

  it('takes the luck of the server, and without it the same one for everybody', () => {
    expect(luckOf(12, [0.2, 0.9])).toEqual([0.2, 0.9]);
    expect(luckOf(12)).toEqual(luckOf(12));
    expect(luckOf(12)).not.toEqual(luckOf(13));
    for (const n of luckOf(40)) { expect(n).toBeGreaterThanOrEqual(0); expect(n).toBeLessThan(1); }
  });
});
