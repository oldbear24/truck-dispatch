import { describe, expect, it } from 'vitest';
import type { Goal } from '../api';
import { goalLines } from './goals';

const goals = (now: number[]): Goal[] => (['delivery', 'other_city', 'next_load', 'cities', 'earnings'] as const)
  .map((id, i) => ({ id, now: now[i]!, of: { cities: 3, earnings: 200_000 }[id as string] ?? 1 }));

describe('the first goals', () => {
  it('explain only the next one', () => {
    const lines = goalLines(goals([1, 0, 0, 1, 12_000]));
    expect(lines.map((l) => l.isDone)).toEqual([true, false, false, false, false]);
    expect(lines.filter((l) => l.how).map((l) => l.id)).toEqual(['other_city']);
  });

  it('count where there is something to count', () => {
    expect(goalLines(goals([1, 1, 0, 2, 12_000])).map((l) => l.progress)).toEqual([undefined, undefined, undefined, '2 of 3', '€120 so far']);
    expect(goalLines(goals([0, 0, 0, 0, 0])).every((l) => l.progress === undefined)).toBe(true);
    expect(goalLines(goals([1, 1, 1, 3, 200_000])).every((l) => l.isDone && !l.progress && !l.how)).toBe(true);
  });

  it('leave out what this version of the page does not know', () => {
    expect(goalLines([{ id: 'moon' as never, now: 0, of: 1 }, ...goals([1, 0, 0, 0, 0])]).map((l) => l.id)).not.toContain('moon');
  });
});
