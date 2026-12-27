import { describe, expect, it } from 'vitest';
import { about, whenText } from './records';

describe('the record book', () => {
  it('says when it was in the short year of the game', () => {
    expect(whenText('longest_trip', 0)).toBe('Spring, day 1, year 1');
    expect(whenText('best_day', 28 * 3 + 27)).toBe('Winter, day 28, year 1');
    expect(whenText('best_day', 28 * 4)).toBe('Spring, day 1, year 2');
    expect(whenText('most_tonnes', 28)).toBe('Summer, year 1');
  });

  it('shows each kind of number in its own unit', () => {
    expect(about.longest_trip.value(912_400)).toBe('912 km');
    expect(about.best_day.value(123_456)).toBe('€1,235');
    expect(about.most_tonnes.value(318_500)).toBe('318.5 t');
    expect(about.most_tonnes.value(1_240_000)).toBe('1,240 t');
  });
});
