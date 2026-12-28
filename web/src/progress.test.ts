import { describe, expect, it } from 'vitest';
import { newKey, type Leg, type RoutePoint, type Segment } from './api';
import { positionAt, positionOn, reachedAt, roadIdsOf, splitRoute, splitTrip, stageAt, waysOf } from './progress';

const stages: Segment[] = [
  { kind: 'load', leg: 0, startsAt: 0, endsAt: 10, driveFrom: 0, driveTo: 0 },
  { kind: 'drive', leg: 0, startsAt: 10, endsAt: 30, driveFrom: 0, driveTo: 80 },
  { kind: 'break', leg: 0, startsAt: 30, endsAt: 40, driveFrom: 80, driveTo: 80 },
  { kind: 'drive', leg: 0, startsAt: 40, endsAt: 45, driveFrom: 80, driveTo: 100 },
  { kind: 'unload', leg: 0, startsAt: 45, endsAt: 55, driveFrom: 100, driveTo: 100 },
];

describe('trip progress', () => {
  it('finds the running stage, also at boundaries and after arrival', () => {
    expect([-5, 0, 10, 29, 30, 54, 55, 999].map((t) => stageAt(stages, t))).toEqual([0, 0, 1, 1, 2, 4, 4, 4]);
  });

  it('moves only while driving', () => {
    expect([-5, 5, 10, 20, 30, 35, 40, 45, 50, 999].map((t) => reachedAt(stages, t).driven)).toEqual([0, 0, 0, 40, 80, 80, 80, 100, 100, 100]);
  });
});

describe('position on the route', () => {
  const route: RoutePoint[] = [[14, 50, 0], [15, 50, 50], [15, 52, 100]];

  it('interpolates by driving time and joins both parts at the truck', () => {
    const { behind, ahead } = splitRoute(route, 75);
    expect(positionOn(route, 75)).toEqual([15, 51]);
    expect(behind).toEqual([[14, 50], [15, 50], [15, 51]]);
    expect(ahead).toEqual([[15, 51], [15, 52]]);
  });

  it('stays on the route at and beyond both ends', () => {
    expect([0, 50, 500].map((t) => positionOn(route, t))).toEqual([[14, 50], [15, 50], [15, 52]]);
  });
});

describe('a trip with several legs', () => {
  const leg = (routeId: string, loaded = true): Leg => ({ fromPlace: null, toPlace: null, routeId, meters: 1000, loaded });
  const drive = (leg: number, startsAt: number, driveTo: number): Segment => ({ kind: 'drive', leg, startsAt, endsAt: startsAt + 10, driveFrom: 0, driveTo });
  // To the load, load, then two drives with it. The driving time starts again with each leg.
  const trip = {
    legs: [leg('short', false), leg('main'), leg('last')],
    segments: [drive(0, 0, 10), { ...drive(1, 10, 0), kind: 'load' as const }, drive(1, 20, 100), drive(2, 30, 50)],
  };
  const roads = new Map<string, RoutePoint[]>([['short', [[0, 0, 0], [1, 0, 10]]], ['main', [[1, 0, 0], [1, 10, 100]]], ['last', [[1, 10, 0], [6, 10, 50]]]]);

  it('has its truck on the road of the running leg', () => {
    expect([0, 5, 10, 15, 25, 30, 35, 99].map((t) => positionAt(trip, roads, t))).toEqual([[0, 0], [0.5, 0], [1, 0], [1, 0], [1, 5], [1, 10], [3.5, 10], [6, 10]]);
  });

  it('has the finished legs behind the truck and the others ahead', () => {
    expect(splitTrip(trip, roads, 25)).toEqual([
      { behind: [[0, 0], [1, 0]], ahead: null },
      { behind: [[1, 0], [1, 5]], ahead: [[1, 5], [1, 10]] },
      { behind: null, ahead: [[1, 10], [6, 10]] },
    ]);
  });

  it('has no line for a truck that has not left, and one of two points at least', () => {
    expect(splitTrip(trip, roads, -5)![0]).toEqual({ behind: [[0, 0], [0, 0]], ahead: [[0, 0], [1, 0]] });
  });

  it('waits for the roads', () => {
    const some = new Map([...roads].filter(([id]) => id !== 'last'));
    expect(splitTrip(trip, some, 5)).toBeUndefined();
    expect(positionAt(trip, some, 5)).toEqual([0.5, 0]);
    expect(positionAt(trip, some, 35)).toBeUndefined();
  });
});

describe('a trip that leaves its road', () => {
  const drive = (startsAt: number, driveFrom: number, driveTo: number, detour: number | null = null): Segment => ({ kind: 'drive', leg: 0, startsAt, endsAt: startsAt + 10, driveFrom, driveTo, detour });
  // Off the road at 40, a break, and back on it at 60. The part between was skipped.
  const trip = {
    legs: [{ fromPlace: null, toPlace: null, routeId: 'main', meters: 1000, loaded: true }] as Leg[],
    detours: [{ routeId: 'in', meters: 5 }, { routeId: 'out', meters: 5 }],
    segments: [drive(0, 0, 40), drive(10, 0, 8, 0), { ...drive(20, 8, 8, 0), kind: 'break' as const }, drive(30, 0, 8, 1), drive(40, 60, 100)],
  };
  const roads = new Map<string, RoutePoint[]>([['main', [[0, 0, 0], [5, 0, 50], [10, 0, 100]]], ['in', [[4, 0, 0], [4, 1, 8]]], ['out', [[4, 1, 0], [6, 0, 8]]]]);

  it('has its truck on the other road, also while it stands there', () => {
    expect([5, 15, 25, 35, 40, 45, 99].map((t) => positionAt(trip, roads, t))).toEqual([[2, 0], [4, 0.5], [4, 1], [5, 0.5], [6, 0], [8, 0], [10, 0]]);
  });

  it('is drawn as it is driven, without the part that is skipped', () => {
    expect(waysOf(trip, roads)).toEqual([[[0, 0], [4, 0], [4, 0], [4, 1], [4, 1], [6, 0], [6, 0], [10, 0]]]);
    expect(splitTrip(trip, roads, 15)).toEqual([{ behind: [[0, 0], [4, 0], [4, 0], [4, 0.5]], ahead: [[4, 0.5], [4, 1], [4, 1], [6, 0], [6, 0], [10, 0]] }]);
  });

  it('needs the roads of its detours, but goes on without them', () => {
    expect(roadIdsOf(trip)).toEqual(['main', 'in', 'out']);
    const some = new Map([...roads].filter(([id]) => id === 'main'));
    for (const t of [{ ...trip, detours: undefined }, trip]) {
      expect([15, 25, 35, 45].map((now) => positionAt(t, some, now))).toEqual([[4, 0], [4, 0], [4, 0], [8, 0]]);
      expect(splitTrip(t, some, 25)).toEqual([{ behind: [[0, 0], [4, 0]], ahead: [[4, 0], [4, 0], [6, 0], [10, 0]] }]);
    }
  });
});

it('makes keys the server accepts', () => {
  expect(newKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
