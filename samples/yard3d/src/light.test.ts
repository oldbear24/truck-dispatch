import { describe, expect, it } from 'vitest';
import { lightAt, partOfDay } from './light';

const everyMinute = Array.from({ length: 24 * 60 }, (_, i) => i / 60);
const brightness = (c: number[]) => c.reduce((sum, v) => sum + v, 0) / 3;

describe('light for a time of day', () => {
  it('has a high sun and no lamps at noon', () => {
    const noon = lightAt(13);
    expect(noon.from[1]).toBeGreaterThan(0.8);
    expect(noon.lamps).toBe(0);
  });

  it('comes from the east in the morning and from the west in the evening', () => {
    expect(lightAt(7).from[0]).toBeGreaterThan(0.5);
    expect(lightAt(19).from[0]).toBeLessThan(-0.5);
  });

  it('has lamps on and a dark blue sky at night', () => {
    const late = lightAt(23);
    expect(late.lamps).toBe(1);
    expect(brightness(late.sky)).toBeLessThan(brightness(lightAt(13).sky) / 3);
    expect(late.sky[2]).toBeGreaterThan(late.sky[0]);
  });

  it('never shines from below the ground and never gets fully dark', () => {
    for (const hour of everyMinute) {
      const light = lightAt(hour);
      expect(light.from[1]).toBeGreaterThan(0);
      expect(light.softPower).toBeGreaterThan(0.5);
    }
  });

  it('changes without a visible jump, also at midnight, sunrise and sunset', () => {
    for (const hour of everyMinute) {
      const [a, b] = [lightAt(hour), lightAt(hour + 1 / 60)];
      expect(Math.abs(a.sunPower - b.sunPower)).toBeLessThan(0.1);
      expect(Math.abs(a.lamps - b.lamps)).toBeLessThan(0.05);
      expect(Math.abs(brightness(a.sky) - brightness(b.sky))).toBeLessThan(0.02);
    }
  });
});

it('names the part of the day', () => {
  expect([0, 5.4, 7, 13, 19, 23, 24].map(partOfDay)).toEqual(['Night', 'Night', 'Morning', 'Day', 'Evening', 'Night', 'Night']);
});
