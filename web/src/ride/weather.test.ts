import { describe, expect, it } from 'vitest';
import type { WeatherKind } from '../api';
import type { Season } from '../yard/outside';
import { airOf, awakeAt, discOf, duskAt, flashAt, isSunUp, lightOn } from './weather';

const hours = Array.from({ length: 24 * 12 }, (_, i) => i / 12);
const seasons: Season[] = ['spring', 'summer', 'autumn', 'winter'];

describe('the sky on the way', () => {
  it('has as many clouds as the weather of the game', () => {
    const cover = (kind: WeatherKind) => airOf({ kind }, 12).cover;
    expect(cover('clear')).toBeLessThan(cover('clouds'));
    expect(cover('clouds')).toBeLessThan(cover('storm'));
    // A page that knows only the amounts has clouds with the rain, too.
    expect(airOf({ rain: 0.5 }, 12).cover).toBeGreaterThan(0.6);
    for (const v of Object.values(airOf({ rain: 1, snowfall: 1, fog: 1, snow: 1 }, 7))) if (typeof v === 'number') expect(v).toBeLessThanOrEqual(1);
  });

  it('has fog in the valley in the morning, and none at noon', () => {
    expect(airOf({ kind: 'clear', season: 'autumn' }, 8.5).mist).toBeGreaterThan(0.3);
    expect(airOf({ kind: 'clear' }, 13).mist).toBe(0);
    expect(airOf({ kind: 'fog', fog: 0.8 }, 13).mist).toBeGreaterThan(0.5);
  });

  it('glows only when the sun rises and sets, and less behind clouds', () => {
    for (const season of seasons) {
      const clear = airOf({ kind: 'clear', season }, 12);
      expect(duskAt(12.5, { season }, clear)).toBe(0);
      expect(duskAt(1, { season }, clear)).toBe(0);
      expect(Math.max(...hours.filter((h) => h > 14).map((h) => duskAt(h, { season }, clear)))).toBeGreaterThan(0.9);
      expect(Math.max(...hours.map((h) => duskAt(h, { season }, airOf({ kind: 'rain', rain: 0.8, season }, h))))).toBeLessThan(0.4);
    }
  });

  it('has the sun by day and the moon at night, and both go from the east to the west', () => {
    for (const season of seasons) {
      const at = (hour: number) => lightOn(hour, { season }, airOf({ season }, hour)).from;
      expect([isSunUp(12, { season }), isSunUp(1, { season })]).toEqual([true, false]);
      expect(at(10)[0]).toBeGreaterThan(at(15)[0]);
      expect(at(23)[0]).toBeGreaterThan(at(3)[0]);
      for (const hour of hours) {
        const from = at(hour);
        expect(Math.hypot(...from)).toBeCloseTo(1, 1);
        const disc = discOf(from, isSunUp(hour, { season }));
        // One always sees it above the land, and never higher than its light comes from.
        expect(disc[1]).toBeGreaterThan(0);
        expect(disc[1]).toBeLessThanOrEqual(from[1] + 1e-9);
      }
    }
  });

  it('lets most people sleep at night', () => {
    expect(awakeAt(20)).toBeGreaterThan(0.5);
    expect(awakeAt(3)).toBeLessThan(0.2);
    for (const hour of hours) expect(Math.abs(awakeAt((hour + 0.1) % 24) - awakeAt(hour))).toBeLessThan(0.05);
  });
});

describe('a thunderstorm far away', () => {
  const seconds = Array.from({ length: 60 * 60 * 20 }, (_, i) => i / 20);
  const flashes = seconds.map((s) => flashAt(s));

  it('flashes now and then, and never fast', () => {
    const starts = seconds.filter((_, i) => flashes[i] && !flashes[i - 1]);
    expect(starts.length).toBeGreaterThan(80);
    // At most twice in a second, which is safe for everybody
    let ups = 0;
    for (let i = 1; i < flashes.length; i++) if ((flashes[i]?.bright ?? 0) > (flashes[i - 1]?.bright ?? 0) + 0.2) ups++;
    expect(ups).toBeLessThanOrEqual(starts.length * 2);
    for (const flash of flashes) if (flash) { expect(flash.bright).toBeGreaterThanOrEqual(0); expect(flash.bright).toBeLessThanOrEqual(1); }
  });
});
