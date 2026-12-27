import { describe, expect, it } from 'vitest';
import { newKey, type RoutePoint, type Segment } from './api';
import { drivenAt, splitRoute, stageAt } from './progress';

const stages: Segment[] = [
  { kind: 'load', startsAt: 0, endsAt: 10, driveFrom: 0, driveTo: 0 },
  { kind: 'drive', startsAt: 10, endsAt: 30, driveFrom: 0, driveTo: 80 },
  { kind: 'break', startsAt: 30, endsAt: 40, driveFrom: 80, driveTo: 80 },
  { kind: 'drive', startsAt: 40, endsAt: 45, driveFrom: 80, driveTo: 100 },
  { kind: 'unload', startsAt: 45, endsAt: 55, driveFrom: 100, driveTo: 100 },
];

describe('trip progress', () => {
  it('finds the running stage, also at boundaries and after arrival', () => {
    expect([-5, 0, 10, 29, 30, 54, 55, 999].map((t) => stageAt(stages, t))).toEqual([0, 0, 1, 1, 2, 4, 4, 4]);
  });

  it('moves only while driving', () => {
    expect([-5, 5, 10, 20, 30, 35, 40, 45, 50, 999].map((t) => drivenAt(stages, t))).toEqual([0, 0, 0, 40, 80, 80, 80, 100, 100, 100]);
  });
});

describe('position on the route', () => {
  const route: RoutePoint[] = [[14, 50, 0], [15, 50, 50], [15, 52, 100]];

  it('interpolates by driving time and joins both parts at the truck', () => {
    const { position, behind, ahead } = splitRoute(route, 75);
    expect(position).toEqual([15, 51]);
    expect(behind).toEqual([[14, 50], [15, 50], [15, 51]]);
    expect(ahead).toEqual([[15, 51], [15, 52]]);
  });

  it('stays on the route at and beyond both ends', () => {
    expect(splitRoute(route, 0).position).toEqual([14, 50]);
    expect(splitRoute(route, 50).position).toEqual([15, 50]);
    expect(splitRoute(route, 500).position).toEqual([15, 52]);
  });
});

it('makes keys the server accepts', () => {
  expect(newKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
