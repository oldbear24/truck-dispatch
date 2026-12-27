import { describe, expect, it } from 'vitest';
import { clockText, demoSpeed, gameSpeed, hourAfter } from './clock';

const minute = 60_000;

describe('game clock', () => {
  it('runs four game hours per real hour', () => {
    expect(hourAfter(8, 60 * minute, gameSpeed)).toBeCloseTo(12);
    expect(hourAfter(8, 15 * minute, gameSpeed)).toBeCloseTo(9);
  });

  it('starts a new day after midnight', () => {
    expect(hourAfter(23, 30 * minute, gameSpeed)).toBeCloseTo(1);
  });

  it('shows a whole day in a minute at demo speed', () => {
    expect(hourAfter(6, minute / 2, demoSpeed)).toBeCloseTo(18);
    expect(hourAfter(6, minute, demoSpeed)).toBeCloseTo(6);
  });

  it('writes the time without rounding up to the next minute', () => {
    expect([0, 7, 13.25, 23.999, 24, -1].map(clockText)).toEqual(['00:00', '07:00', '13:15', '23:59', '00:00', '23:00']);
  });
});
