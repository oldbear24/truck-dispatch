import { describe, expect, it } from 'vitest';
import { airOf, discOf, duskAt, isSunUp, lightOn } from '../ride/weather';
import type { Light } from './light';
import { lightFor, type Season } from './outside';

const seasons: Season[] = ['spring', 'summer', 'autumn', 'winter'];
const [helsinki, rovaniemi] = [60.2, 66.5];
const hours = Array.from({ length: 24 * 20 + 1 }, (_, i) => i / 20);
const upFor = (season: Season, lat?: number) => hours.slice(1).filter((h) => isSunUp(h, { season, lat })).length / 20;
const numbers = ({ from, sun, sunPower, sky, horizon, above, below, softPower, lamps }: Light) => [...sun, sunPower / 3, ...sky, ...horizon, ...above, ...below, softPower, lamps, ...from];

describe('the sun of the north', () => {
  it('does not set in Rovaniemi in summer, and does not rise in winter', () => {
    expect(upFor('summer', rovaniemi)).toBe(24);
    expect(upFor('winter', rovaniemi)).toBe(0);
    // At noon in winter it is no black night, and at midnight in summer no full day.
    const blue = (h: number, season: Season) => lightFor(h, { season, lat: rovaniemi }).sky[2];
    expect(blue(13, 'winter')).toBeGreaterThan(blue(0, 'winter') * 1.5);
    expect(blue(0.5, 'summer')).toBeGreaterThan(blue(0, 'winter') * 2);
  });

  it('makes long summer days and short winter days in Helsinki', () => {
    expect(upFor('summer', helsinki)).toBeGreaterThan(18);
    expect(upFor('summer', helsinki)).toBeLessThan(21);
    expect(upFor('winter', helsinki)).toBeGreaterThan(4.5);
    expect(upFor('winter', helsinki)).toBeLessThan(7);
  });

  it('moves and changes without a jump, also at noon and at midnight', () => {
    for (const lat of [helsinki, 63.1, 65, rovaniemi]) for (const season of seasons) {
      const all = hours.map((h) => {
        const outside = { season, lat };
        const air = airOf(outside, h);
        return { light: lightOn(h, outside, air), rest: [air.mist, duskAt(h, outside, air)], isUp: isSunUp(h, outside) };
      });
      expect(Math.max(...numbers(all[0]!.light).map((v, i) => Math.abs(v - numbers(all.at(-1)!.light)[i]!)))).toBeLessThan(0.001);
      all.slice(1).forEach(({ light, rest, isUp }, i) => {
        const old = all[i]!;
        const steps = numbers(light).map((v, k) => Math.abs(v - numbers(old.light)[k]!));
        // When the sun and the moon swap, there is hardly any light from either of them.
        if (isUp !== old.isUp) expect(Math.min(light.sunPower, old.light.sunPower), `${lat} ${season} ${hours[i + 1]}`).toBeLessThan(0.45);
        else expect(Math.max(...steps), `${lat} ${season} ${hours[i + 1]}`).toBeLessThan(0.14);
        expect(Math.max(...rest.map((v, k) => Math.abs(v - old.rest[k]!)))).toBeLessThan(0.14);
        expect(light.from[1]).toBeGreaterThan(0);
        expect(discOf(light.from, isUp)[1]).toBeGreaterThan(0);
      });
    }
  });

  it('changes nothing in the south', () => {
    for (const season of seasons) for (const h of hours.slice(0, -1)) {
      const [plain, here] = [{ season }, { season, lat: 54.4 }];
      expect(lightFor(h, here)).toEqual(lightFor(h, plain));
      expect(lightOn(h, here, airOf(here, h))).toEqual(lightOn(h, plain, airOf(plain, h)));
    }
  });
});
