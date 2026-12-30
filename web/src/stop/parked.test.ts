import { expect, it } from 'vitest';
import type { RoutePoint, Truck } from '../api';
import { canRideAlong } from '../ride/company';
import { drivenAt, planOf, stageOf } from '../ride/stages';
import { parkedAt } from './parked';

const road = Array.from({ length: 11 }, (_, i): RoutePoint => [14 + i / 50, 50, i * 60_000]);
const stop = { id: 'n1', kind: 'parking', name: '', near: 'Nossen', fuel: false, lon: 14.08, lat: 50 } as const;
const truck = (more: object) => ({ id: 7, trip: null, at: { stop, since: 1_000_000, load: null, routeId: 'r', drivenMs: 240_000, ...more } }) as unknown as Truck;

it('lets somebody ride along with a vehicle that stands at the road', () => {
  const parked = parkedAt(truck({}), road)!;
  const now = 1_000_000 + 48 * 3_600_000;
  expect(canRideAlong(parked, now)).toBe(true);
  const plan = planOf(parked.trip!, new Map([['r', road]]), now)!;
  // It stands beside the road where it has come from, and the road goes on after it.
  expect(stageOf(plan.stages, now)?.kind).toBe('rest');
  expect(drivenAt(plan.stages, now)).toBe(240_000);
  expect(plan.route.at(-1)).toEqual(road.at(-1));
});

it('needs the road for that', () => {
  expect([parkedAt(truck({}), undefined), parkedAt(truck({ routeId: undefined }), road), parkedAt({ at: null } as Truck, road)]).toEqual([null, null, null]);
});
