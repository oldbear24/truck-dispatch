import { describe, expect, it } from 'vitest';
import { awayFor, list, tripsText } from './away';

describe('the summary after an absence', () => {
  it('says how many trips have ended, and how many were late', () => {
    expect(tripsText({ trips: 0, late: 0 })).toBe('No trip has ended.');
    expect(tripsText({ trips: 1, late: 0 })).toBe('1 trip has ended.');
    expect(tripsText({ trips: 1, late: 1 })).toBe('1 trip has ended, and it was late.');
    expect(tripsText({ trips: 5, late: 0 })).toBe('5 trips have ended.');
    expect(tripsText({ trips: 5, late: 1 })).toBe('5 trips have ended, 1 of them late.');
    expect(tripsText({ trips: 2, late: 2 })).toBe('2 trips have ended, all of them late.');
  });

  it('lists names like people do', () => {
    expect(list([])).toBe('');
    expect(list(['Kiel'])).toBe('Kiel');
    expect(list(['Kiel', 'Berlin'])).toBe('Kiel and Berlin');
    expect(list(['Kiel', 'Berlin', 'Brno'])).toBe('Kiel, Berlin and Brno');
  });

  it('rounds a long time', () => {
    const minute = 60_000;
    expect(awayFor(75 * minute)).toBe('1 h 15 min');
    expect(awayFor(9.4 * 60 * minute)).toBe('9 h');
    expect(awayFor(49 * 60 * minute)).toBe('2 days');
  });
});
