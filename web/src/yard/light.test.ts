import { describe, expect, it } from 'vitest';
import { css, hourOf, isNewLight, type Light, lightAt } from './light';

const everyMinute = Array.from({ length: 24 * 60 }, (_, i) => i / 60);
const brightness = (c: number[]) => c.reduce((sum, v) => sum + v, 0) / 3;

it('reads the hour from the game clock', () => {
  expect(hourOf(Date.UTC(2031, 4, 6, 19, 30))).toBeCloseTo(19.5, 6);
  expect(hourOf(Date.UTC(2031, 4, 7))).toBe(0);
});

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
      const [a, b] = [lightAt(hour), lightAt((hour + 1 / 60) % 24)];
      expect(Math.abs(a.sunPower - b.sunPower)).toBeLessThan(0.1);
      expect(Math.abs(a.lamps - b.lamps)).toBeLessThan(0.05);
      expect(Math.abs(brightness(a.sky) - brightness(b.sky))).toBeLessThan(0.02);
    }
  });
});

describe('a new picture for a new light', () => {
  /** Hours of all pictures between two times. The clock ticks once a second, and a game hour takes 15 minutes. */
  const pictures = (from: number, to: number) => {
    const hours: number[] = [];
    let drawn: Light | null = null;
    for (let hour = from; hour < to; hour += 1 / 900) {
      const now = lightAt(hour);
      if (drawn && !isNewLight(drawn, now)) continue;
      drawn = now;
      hours.push(hour);
    }
    return hours;
  };

  it('is not needed while nothing changes at night', () => {
    expect(pictures(0, 4.7)).toHaveLength(1);
  });

  it('is needed a few times a minute at most', () => {
    const day = pictures(0, 24);
    expect(day.length).toBeLessThan(360 * 3); // a game day takes 360 minutes
    const busiest = Math.max(...day.map((hour) => day.filter((h) => h >= hour && h < hour + 1 / 15).length));
    expect(busiest).toBeLessThanOrEqual(12);
  });
});

it('writes and mixes colours for CSS', () => {
  expect(css([1, 0.5, 0])).toBe('rgb(255 128 0)');
  expect(css([1, 1, 1], [0, 0, 0], 0.5)).toBe('rgb(128 128 128)');
});
