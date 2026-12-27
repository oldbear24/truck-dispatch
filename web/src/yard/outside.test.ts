import { describe, expect, it } from 'vitest';
import { isNewLight, type Light, lightAt } from './light';
import { isNewWeather, lightFor, likeInSpring, natureOf, outsideText, type Season, weatherOf } from './outside';

const seasons: Season[] = ['spring', 'summer', 'autumn', 'winter'];
const everyMinute = Array.from({ length: 24 * 60 }, (_, i) => i / 60);
const brightness = (c: readonly number[]) => c.reduce((sum, v) => sum + v, 0) / 3;
const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

it('looks as always when nothing is known', () => {
  for (const hour of [3, 7, 13, 19, 23]) expect(lightFor(hour)).toEqual(lightAt(hour));
  expect(natureOf()).toEqual(natureOf('summer'));
  expect(weatherOf()).toEqual({ snow: 0, snowfall: 0, rain: 0, fog: 0 });
  expect(outsideText()).toBe('');
});

describe('the day in a season', () => {
  it('is bright on a summer evening and dark on a winter evening', () => {
    expect(lightFor(19, { season: 'summer' }).lamps).toBe(0);
    expect(lightFor(20.5, { season: 'summer' }).sunPower).toBeGreaterThan(2.5);
    expect(lightFor(19, { season: 'winter' }).lamps).toBe(1);
    expect(lightFor(7, { season: 'winter' }).lamps).toBe(1);
    expect(lightFor(23.5, { season: 'summer' }).lamps).toBe(1);
  });

  it.each(seasons)('goes on without a jump, in %s', (season) => {
    for (const hour of everyMinute) {
      const [a, b] = [likeInSpring(hour, season), likeInSpring((hour + 1 / 60) % 24, season)];
      expect(((b - a + 24) % 24)).toBeGreaterThan(0);
      expect(((b - a + 24) % 24) * 60).toBeLessThan(4.1);
    }
    expect(likeInSpring(13, season)).toBeCloseTo(13, 6);
  });

  it.each(seasons)('needs only a few pictures a minute, in %s', (season) => {
    const hours: number[] = [];
    let drawn: Light | null = null;
    for (let hour = 0; hour < 24; hour += 1 / 900) { // a tick of the clock, with 15 minutes for a game hour
      const now = lightFor(hour, { season });
      if (drawn && !isNewLight(drawn, now)) continue;
      drawn = now;
      hours.push(hour);
    }
    expect(hours.length).toBeLessThan(360 * 3);
    expect(Math.max(...hours.map((hour) => hours.filter((h) => h >= hour && h < hour + 1 / 15).length))).toBeLessThanOrEqual(15);
  });
});

describe('the colours of a season', () => {
  it('are fresh green in spring, warm in autumn and without leaves in winter', () => {
    for (const leaf of natureOf('autumn').leaves) expect(parse(leaf)[0]).toBeGreaterThan(parse(leaf)[1]); // more red than green
    for (const leaf of natureOf('spring').leaves) expect(parse(leaf)[1]).toBeGreaterThan(parse(leaf)[0]);
    expect(brightness(parse(natureOf('spring').leaves[0]!))).toBeGreaterThan(brightness(parse(natureOf('summer').leaves[0]!)));
    expect(natureOf('winter').isBare).toBe(true);
    expect(seasons.filter((season) => natureOf(season).fallen > 0)).toEqual(['autumn']);
  });
});

describe('the weather', () => {
  it('takes only amounts from 0 to 1', () => {
    expect(weatherOf({ snow: 7, rain: -2, fog: Number.NaN })).toEqual({ snow: 1, snowfall: 0, rain: 0, fog: 0 });
  });

  it('makes the sun weaker and the sky grey, but never the yard black', () => {
    const [clear, wet] = [lightFor(13), lightFor(13, { rain: 1 })];
    expect(wet.sunPower).toBeLessThan(clear.sunPower / 2);
    const spread = ({ sky }: Light) => Math.max(...sky) - Math.min(...sky);
    expect(spread(wet)).toBeLessThan(spread(clear) / 2);
    for (const hour of everyMinute) expect(lightFor(hour, { rain: 1, fog: 1, snowfall: 1 }).softPower).toBeGreaterThan(0.5);
  });

  it('is drawn again only when somebody can see the difference', () => {
    const now = weatherOf({ snow: 0.5 });
    expect(isNewWeather(now, weatherOf({ snow: 0.51 }))).toBe(false);
    expect(isNewWeather(now, weatherOf({ snow: 0.6 }))).toBe(true);
    expect(isNewWeather(weatherOf({ rain: 0.01 }), weatherOf())).toBe(true); // the last drops go away
  });
});

it('says in words what it is like outside', () => {
  expect(outsideText({ season: 'winter', snow: 1, snowfall: 0.4 }, true)).toBe('It is winter. Snow lies in the yard. It is snowing. The yard has Christmas lights.');
  expect(outsideText({ rain: 0.5, fog: 0.5 })).toBe('It is raining. It is foggy.');
});
