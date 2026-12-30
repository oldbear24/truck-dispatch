import { expect, it } from 'vitest';
import type { PublicYard } from '../api';
import { buildingsOf, sitesOf } from './yards';

it('tells an admin what stands in a yard, and what an admin can finish', () => {
  const plots: PublicYard['plots'] = [{ plot: 1, kind: 'workshop', level: 1, site: { level: 2, step: 1 } }, { plot: 2, kind: 'office', level: 0, site: { level: 1, step: 3 } }, { plot: 3, kind: null, level: 0, site: null }];
  expect(buildingsOf({ plots })).toEqual(['Workshop, level 1']);
  expect(sitesOf({ growth: 2, plots })).toEqual(['Larger yard', 'Workshop, level 2', 'Office, level 1']);
  expect(sitesOf({ growth: null, plots: plots.slice(2) })).toEqual([]);
});
