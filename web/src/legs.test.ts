import { describe, expect, it } from 'vitest';
import type { Segment } from './api';
import { type Drive, approachOf, endsOf, isFetching, mainMeters } from './legs';

const leg = (fromPlace: string | null, toPlace: string | null, km: number, loaded: boolean) => ({ fromPlace, toPlace, routeId: `${fromPlace}-${toPlace}`, meters: km * 1000, loaded });
const short = leg('rail', 'port', 14, false);
const main = leg('port', 'market', 650, true);
const onward = leg('market', 'warehouse', 30, true);
const empty = leg('rail', 'market', 600, false);

describe('the legs of a trip', () => {
  it('can begin with an empty drive to the load', () => {
    expect(approachOf([short, main])).toBe(short);
    expect(approachOf([main, onward])).toBeNull();
    expect(approachOf([empty])).toBeNull(); // nothing waits at its end
    expect(approachOf([])).toBeNull();
  });

  it('count the road with a load, or all of it if there is none', () => {
    expect([[short, main], [short, main, onward], [empty]].map(mainMeters)).toEqual([650_000, 680_000, 600_000]);
  });

  it('go from where the load waits to where it is needed', () => {
    expect(endsOf([short, main])).toEqual({ from: 'port', to: 'market' });
    expect(endsOf([short, main, onward])).toEqual({ from: 'port', to: 'warehouse' });
    expect(endsOf([empty])).toEqual({ from: 'rail', to: 'market' });
  });

  it('have no places in a trip from before cities had them', () => {
    const old: Drive[] = [leg(null, null, 368, true)];
    expect(endsOf(old)).toEqual({ from: null, to: null });
    expect(mainMeters(old)).toBe(368_000);
    expect(endsOf([])).toEqual({ from: null, to: null });
  });
});

it('a truck fetches its load only during the first leg', () => {
  const stage = (leg: number, startsAt: number): Segment => ({ kind: 'drive', leg, startsAt, endsAt: startsAt + 10, driveFrom: 0, driveTo: 1 });
  const segments = [stage(0, 0), stage(1, 10)];
  expect([5, 10, 99].map((t) => isFetching({ legs: [short, main], segments }, t))).toEqual([true, false, false]);
  expect(isFetching({ legs: [empty], segments: [stage(0, 0)] }, 5)).toBe(false);
});
