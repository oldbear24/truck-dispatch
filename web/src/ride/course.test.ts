import { describe, expect, it } from 'vitest';
import type { RoutePoint, Segment } from '../api';
import { Course, type Ground, type Plan } from './course';
import { move } from './motion';
import { createPath } from './path';
import { drivenAt, planOf, type RideStage, stageOf } from './stages';
import { around, layoutOf, moverAt, propNames, sideAt } from './stand';

const minute = 60_000;
/** 40 km to the east at 85 km/h. */
const drive = (40 / 85) * 60 * minute;
const degrees = 40_000 / (111_195 * Math.cos((50 * Math.PI) / 180));
const route: RoutePoint[] = Array.from({ length: 41 }, (_, i) => [14 + (degrees * i) / 40, 50, (drive * i) / 40]);
const path = createPath(route);
const open: Ground = { road: { right: 4.6, isWide: true }, isFree: true };

/** It drives for 40 seconds, stands for 60, and drives on. */
const start = 1_000_000;
const plan = (more: Partial<RideStage> = {}): RideStage[] => {
  const at = 10 * minute;
  return [
    { kind: 'driving', startsAt: start, endsAt: start + 40_000, from: at, to: at + 160_000 },
    { kind: 'break', startsAt: start + 40_000, endsAt: start + 100_000, from: at + 160_000, to: at + 160_000, ...more },
    { kind: 'driving', startsAt: start + 100_000, endsAt: start + 400_000, from: at + 160_000, to: at + 1_360_000 },
  ];
};

function ride(given: Plan, seconds: number, groundAt: (at: number) => Ground | null = () => open, from = 0) {
  const course = new Course(path, given, groundAt, 'curtain');
  const film: { now: number; at: number; speed: number; side: number; isStanding: boolean }[] = [];
  for (let i = 0; i <= seconds * 30; i++) {
    const now = start + from * 1000 + (i * 1000) / 30;
    const motion = course.advance(now, i ? 1 / 30 : 0);
    film.push({ now, ...motion, side: course.sideAt(motion.at), isStanding: course.isStanding });
  }
  return { course, film };
}

describe('the way of a truck that stops', () => {
  it('is soft: it brakes, stands beside the road, and joins again', () => {
    const { film, course } = ride({ stages: () => plan() }, 180, undefined, 10);
    const speeds = film.map((f) => f.speed);
    expect(speeds[0]).toBeCloseTo(85 / 3.6, 0);
    film.slice(1).forEach((f, i) => {
      expect(Math.abs(f.speed - speeds[i]!) * 30).toBeLessThan(7);
      expect(f.at).toBeGreaterThanOrEqual(film[i]!.at);
      expect(Math.abs(f.side - film[i]!.side) * 30).toBeLessThan(4);
    });
    const standing = film.filter((f) => f.isStanding);
    expect(standing.length / 30).toBeGreaterThan(45);
    expect(standing.every((f) => f.speed === 0 && Math.abs(f.side - 9) < 0.01)).toBe(true);
    expect(film.at(-1)!.speed).toBeGreaterThan(20);
    expect(film.at(-1)!.side).toBe(0);
    expect(course.stop).toBeNull();
  });

  it('is there at once for whoever opens the ride while the truck stands', () => {
    const { film } = ride({ stages: () => plan() }, 2, undefined, 60);
    expect(film.every((f) => f.isStanding)).toBe(true);
  });

  it('brakes also for a breakdown that nobody knew of', () => {
    let stages: RideStage[] = [{ ...plan()[0]!, endsAt: start + 400_000, to: 10 * minute + 1_600_000 }];
    const course = new Course(path, { stages: () => stages }, () => open, null);
    let last = course.advance(start, 0);
    for (let i = 1; i < 30 * 70; i++) {
      const now = start + (i * 1000) / 30;
      if (i === 1200) stages = plan({ kind: 'repair', cause: 'belt', helpAt: null });
      const next = course.advance(now, 1 / 30);
      expect(last.speed - next.speed).toBeLessThan(0.2);
      last = next;
    }
    expect(course.isStanding).toBe(true);
    expect(course.sideAt(last.at)).toBeCloseTo(3.1);
  });

  it('does not stop for a break on a bridge', () => {
    const planned = ride({ stages: () => plan() }, 60).course.stop!.at;
    const { course } = ride({ stages: () => plan() }, 60, (at) => ({ ...open, isFree: Math.abs(at - planned) > 20 }));
    expect(Math.abs(course.stop!.at - planned)).toBeGreaterThan(40);
    // The same for somebody who comes later, also if the place is before the planned one.
    const later = ride({ stages: () => plan() }, 1, (at) => ({ ...open, isFree: at < planned - 30 }), 70);
    expect(later.course.stop!.at).toBeLessThan(planned - 50);
    expect(later.film.every((f) => f.isStanding)).toBe(true);
  });

  it('has no speed while the driving time does not grow, also at the start of the road', () => {
    for (const driven of [0, 15 * minute]) {
      const { film } = ride({ driven: () => driven }, 5);
      expect(film.slice(1).every((f) => f.speed === 0 && f.at === film[1]!.at)).toBe(true);
    }
    let now = 0;
    const course = new Course(path, { driven: () => 10 * minute + now * 4 }, () => open, null);
    // The first look only tells where it is, and the picture begins some moments later.
    course.advance(start, 0);
    course.motion = null;
    for (let i = 1; i < 300; i++) course.advance(start + (now = (i * 1000) / 30), 1 / 30);
    expect(course.motion!.speed * 3.6).toBeCloseTo(85, -1);
  });

  it('never rolls back when it is too far ahead', () => {
    expect(move({ at: 500, speed: 3 }, { at: 490, speed: 0, hold: null }, 0.1).at).toBeGreaterThanOrEqual(500);
  });
});

describe('the plan of a trip', () => {
  const road = new Map([['main', route], ['aside', route.slice(0, 5).map(([lon, , driven], i): RoutePoint => [route[20]![0] + (lon - 14) * 0.2, 50 + i * 0.004, driven * 0.2])]]);
  const leg = { fromPlace: null, toPlace: null, routeId: 'main', meters: 40_000, loaded: true };
  const segment = (kind: Segment['kind'], startsAt: number, endsAt: number, driveFrom: number, driveTo = driveFrom, more: Partial<Segment> = {}): Segment => ({ kind, leg: 0, startsAt, endsAt, driveFrom, driveTo, ...more });

  it('becomes the road and the stages of the leg', () => {
    const half = route[20]![2];
    const segments = [segment('load', 0, 1000, 0), segment('drive', 1000, 2000, 0, half), segment('repair', 2000, 602_000, half, half, { cause: 'battery' }), segment('drive', 602_000, 603_000, half, drive), segment('unload', 603_000, 604_000, drive)];
    const { route: way, stages } = planOf({ legs: [leg], segments }, road, 1500)!;
    expect(stages.map((s) => s.kind)).toEqual(['loading', 'driving', 'repair', 'driving', 'unloading']);
    // 15 minutes in the game are less than 4 in reality.
    expect(stages[2]).toMatchObject({ cause: 'battery', helpAt: 602_000 - 225_000, isQuick: true });
    expect(way.at(-1)![2]).toBeCloseTo(drive);
    expect(drivenAt(stages, 1500)).toBeCloseTo(half / 2);
    expect(stageOf(stages, 700_000)?.kind).toBe('unloading');
  });

  it('goes to a rest area and back on one way, and its driving time only grows', () => {
    const half = route[20]![2];
    const long = road.get('aside')!.at(-1)![2];
    const segments = [segment('drive', 0, 1000, 0, half), segment('drive', 1000, 1100, 0, long, { detour: 0 }), segment('rest', 1100, 1200, long, long, { detour: 0 }), segment('drive', 1200, 2000, half, drive)];
    const { route: way, stages } = planOf({ legs: [leg], segments, detours: [{ routeId: 'aside', meters: 1000 }] }, road, 0)!;
    expect(way.every((p, i) => !i || p[2] >= way[i - 1]![2])).toBe(true);
    expect(stages.map((s) => s.kind)).toEqual(['driving', 'driving', 'rest', 'driving']);
    expect(stages.every((s, i) => !i || s.from === stages[i - 1]!.to)).toBe(true);
    expect(planOf({ legs: [leg], segments, detours: [{ routeId: 'unknown', meters: 1 }] }, road, 0)).toBeNull();
  });
});

describe('what stands at the road', () => {
  const stage = (kind: RideStage['kind'], cause?: string): RideStage => ({ kind, cause, startsAt: 0, endsAt: 1, from: 0, to: 0 });
  const causes = ['jam', 'burning_car', 'lost_load', 'fallen_tree', 'animals', 'burst_pipe', 'bridge_joint', 'night_works', 'demonstration', 'film_team', 'slow_transport'];
  const layouts = (['break', 'rest', 'check', 'repair', 'loading', 'unloading'] as const).map((kind) => layoutOf(stage(kind), open.road, 'curtain', 1)).concat(causes.map((c) => layoutOf(stage('trouble', c), open.road, 'curtain', 1)));

  it('leaves the place of the truck and its way free', () => {
    for (const layout of layouts) {
      for (const { prop, ahead, side } of [...layout.props, ...layout.movers.filter((m) => m.way === 'queue')]) {
        expect(propNames).toContain(prop);
        // One drives over a scale.
        if (prop === 'scale') continue;
        const isOnTheWay = ahead > -9 && ahead < 6 && Math.abs(side - sideAt(layout, 0)) < 2;
        expect(isOnTheWay, `${prop} at ${ahead}`).toBe(false);
      }
    }
  });

  it('leads everybody around what lies on the road', () => {
    for (const cause of causes.slice(1)) {
      const layout = layoutOf(stage('trouble', cause), open.road, null, 1);
      expect(sideAt(layout, 0)).toBeCloseTo(0);
      const car = layout.movers[0]!;
      expect(around(layout, car.ahead, car.ahead)).toBeCloseTo(0);
      for (const { prop, ahead, side } of layout.props) {
        for (const way of [sideAt(layout, ahead), car.side + around(layout, car.ahead, ahead)]) expect(Math.abs(side - way), `${prop} of ${cause}`).toBeGreaterThan(prop === 'cone' ? 1.5 : 2);
      }
    }
  });

  it('knows each kind of trouble, and an unknown one is a traffic jam', () => {
    const texts = causes.map((c) => JSON.stringify(layoutOf(stage('trouble', c), open.road, null, 1)));
    expect(new Set(texts).size).toBe(causes.length);
    expect(JSON.stringify(layoutOf(stage('trouble', 'moon_landing'), open.road, null, 1))).toBe(texts[0]);
  });

  it('lets a queue drive off from the front, and the service truck come from behind', () => {
    const { movers } = layoutOf(stage('trouble', 'jam'), open.road, null, 1);
    const [first, last] = [movers.findLast((m) => m.side > -1)!, movers[0]!];
    const clock = { since: 50, left: 1.5, help: Infinity, rest: -1.5 };
    expect(moverAt(first, clock, 0, 11).ahead).toBeGreaterThan(first.ahead);
    expect(moverAt(last, clock, 0, 11).ahead).toBe(last.ahead);
    const help = layoutOf({ ...stage('repair'), helpAt: 0 }, open.road, null, 1).movers[0]!;
    const at = (help_: number) => moverAt(help, { since: 9, left: null, help: help_, rest: 99 }, 0, 0);
    expect(at(20).size).toBe(0);
    expect(at(6).ahead).toBeLessThan(at(1).ahead);
    expect(at(-1)).toMatchObject({ ahead: help.ahead, side: help.side, size: 1 });
  });
});

