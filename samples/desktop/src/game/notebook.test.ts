import { expect, it } from 'vitest';
import { pagesOf } from './notebook';

const visits = (city: string, ...loads: number[]) => loads.map((n, i) => ({ city, at: 100 - i, loads: n, perKm: n ? 100 + 10 * n : null }));

it('says what trucks usually find in a city', () => {
  const text = (...loads: number[]) => pagesOf(visits('berlin', ...loads))[0]!.loads;
  expect(text(3)).toBe('3 loads');
  expect(text(1, 1)).toBe('mostly 1 load');
  expect(text(2, 1, 2)).toBe('mostly 1 or 2 loads');
  expect(text(9, 2, 2, 3, 0)).toBe('mostly 2 or 3 loads');
  expect(text(5, 2)).toBe('mostly 2 to 5 loads');
  expect(text(0, 0)).toBe('mostly no loads');
});

it('keeps one page per city, the latest first, and leaves empty visits out of the pay', () => {
  const pages = pagesOf([...visits('kiel', 2, 0), { city: 'berlin', at: 500, loads: 1, perKm: 140 }]);
  expect(pages.map((p) => [p.city, p.visits, p.perKm])).toEqual([['berlin', 1, 140], ['kiel', 2, 120]]);
  expect(pagesOf(visits('kiel', 0))[0]!.perKm).toBeNull();
});
