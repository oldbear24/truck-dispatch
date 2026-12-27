import { describe, expect, it } from 'vitest';
import { timeText, times } from './push';

describe('the times of the quiet hours', () => {
  it('are written like on a clock', () => {
    expect([0, 420, 1320, 1439].map(timeText)).toEqual(['00:00', '07:00', '22:00', '23:59']);
  });

  it('offer every half hour, and what was chosen elsewhere', () => {
    expect(times(420)).toHaveLength(48);
    expect(times(425).slice(13, 17)).toEqual([390, 420, 425, 450]);
  });
});
