import { describe, expect, it } from 'vitest';
import { calendarAt, dayNumber, dayText, nextSeasonText } from './calendar';

const day = 24 * 3600_000;
const midnight = Date.UTC(2026, 11, 27);
/** The world began in the evening. */
const world = { epoch: midnight + 21 * 3600_000 };

describe('the calendar of the game', () => {
  it('begins with the first day of spring', () => {
    expect(calendarAt(world, world.epoch)).toEqual({ year: 1, season: 'spring', day: 1 });
  });

  it('changes the day at midnight, and not after 24 hours', () => {
    expect(calendarAt(world, midnight + day - 1).day).toBe(1);
    expect(calendarAt(world, midnight + day).day).toBe(2);
    expect(dayNumber(world, midnight + 2 * day)).toBe(2);
  });

  it('has four seasons of 28 days', () => {
    const at = (days: number) => dayText(calendarAt(world, midnight + days * day));
    expect([27, 28, 56, 84, 111].map(at)).toEqual(['Spring, day 28', 'Summer, day 1', 'Autumn, day 1', 'Winter, day 1', 'Winter, day 28']);
    expect(calendarAt(world, midnight + 112 * day)).toEqual({ year: 2, season: 'spring', day: 1 });
  });

  it('says when the next season starts', () => {
    expect(nextSeasonText({ season: 'spring', day: 1 })).toBe('Summer starts in 28 days');
    expect(nextSeasonText({ season: 'winter', day: 28 })).toBe('Spring starts tomorrow');
  });

  it('does not break when the clock of the browser is behind', () => {
    expect(calendarAt(world, world.epoch - 5 * day)).toEqual({ year: 1, season: 'spring', day: 1 });
  });
});
