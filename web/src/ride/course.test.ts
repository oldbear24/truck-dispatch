import { describe, expect, it } from 'vitest';
import type { RoutePoint, Segment } from '../api';
import { isSameWay } from './company';
import { Course, type Ground, type Plan } from './course';
import { move } from './motion';
import { createPath, spotAt } from './path';
import { drivenAt, planOf, type RideStage, stageOf } from './stages';
import { type Mover, around, layoutOf, moverAt, propNames, sideAt } from './stand';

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

  /** A breakdown after 40 seconds, in a world that is `pace` times as fast as usual. */
  function breakDown(pace: number, groundAt: (at: number) => Ground | null = () => open) {
    const [first, second] = plan({ kind: 'repair', cause: 'belt', helpAt: null }) as [RideStage, RideStage];
    const from = first.from;
    const until = from + 160_000 * pace;
    let stages: RideStage[] = [{ ...first, endsAt: start + 80_000, to: from + 320_000 * pace }];
    const course = new Course(path, { stages: () => stages }, groundAt, null, pace);
    course.advance(start + 8000, 0);
    let last = { at: course.motion!.at, side: 0, speed: course.motion!.speed };
    let [stood, cutAt]: (number | null)[] = [null, null];
    for (let i = 1; i < 30 * 50; i++) {
      const seconds = 8 + i / 30;
      if (seconds > 40) stages = [{ ...first, to: until }, { ...second, from: until, to: until }];
      const { at, speed } = course.advance(start + seconds * 1000, 1 / 30);
      const next = { at, speed, side: course.sideAt(at) };
      if (course.needsCut) {
        cutAt ??= seconds - 40;
        course.cut();
      } else if (cutAt === null) {
        expect(Math.abs(next.speed - last.speed)).toBeLessThan(0.45 * pace);
        expect(Math.abs(next.side - last.side)).toBeLessThan(0.15 * Math.max(0.5, pace));
      }
      if (course.isStanding) stood ??= seconds - 40;
      last = next;
    }
    return { stood, cutAt, side: last.side, speed: last.speed };
  }

  it('brakes also for a breakdown that nobody knew of, and stands after some seconds in a fast world, too', () => {
    for (const pace of [0.25, 1, 3]) {
      const { stood, cutAt, side } = breakDown(pace);
      expect(cutAt).toBeNull();
      expect(stood).toBeLessThan(8);
      expect(side).toBeCloseTo(3.1);
    }
  });

  it('is chosen before one sees the place well, but not when nobody knew of it', () => {
    const known = new Course(path, { stages: () => plan() }, () => open, 'curtain');
    let now = start;
    while (!known.stop) known.advance((now += 33), 1 / 30);
    expect((known.stop.at - known.motion!.at) * 4).toBeGreaterThan(300);
    expect(known.stop.isSudden).toBe(false);

    let stages = [{ ...plan()[0]!, endsAt: start + 400_000, to: 10 * minute + 1_600_000 }];
    const sudden = new Course(path, { stages: () => stages }, () => open, 'curtain');
    for (now = start; now < start + 20_000; now += 33) sudden.advance(now, 1 / 30);
    expect(sudden.stop).toBeNull();
    stages = [{ ...stages[0]!, endsAt: now, to: 10 * minute + 80_000 }, { kind: 'repair', startsAt: now, endsAt: now + 100_000, from: 10 * minute + 80_000, to: 10 * minute + 80_000 }];
    sudden.advance(now + 33, 1 / 30);
    expect(sudden.stop?.isSudden).toBe(true);
  });

  it('is put to its place when it breaks down in a long tunnel', () => {
    const at = breakDown(1).stood!;
    const { cutAt, stood } = breakDown(1, (i) => ({ ...open, isFree: i > 1230, isTunnel: i <= 1230 }));
    // There is a hard shoulder on a bridge.
    expect(breakDown(1, () => ({ ...open, isFree: false })).cutAt).toBeNull();
    expect(cutAt).toBeLessThan(0.5);
    expect(stood).toBeLessThan(at);
  });

  it('stands in time when it knows of the stop', () => {
    const { film } = ride({ stages: () => plan() }, 60);
    const standing = film.find((f) => f.isStanding)!;
    expect(Math.abs(standing.now - (start + 40_000))).toBeLessThan(8000);
  });

  it('stands at the edge of a bridge that never ends, without a car park', () => {
    const { course } = ride({ stages: () => plan() }, 60, () => ({ ...open, isFree: false }));
    expect(course.isStanding).toBe(true);
    expect(course.stop!.layout.pad).toBeNull();
    expect(course.sideAt(course.motion!.at)).toBeCloseTo(3.1);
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

describe('a truck with a trailer', () => {
  const road = new Map([['main', route]]);
  const leg = { fromPlace: null, toPlace: null, routeId: 'main', meters: 40_000, loaded: true };
  const segment = (kind: Segment['kind'], startsAt: number, endsAt: number, driveFrom: number, driveTo = driveFrom): Segment => ({ kind, leg: 0, startsAt, endsAt, driveFrom, driveTo });
  const half = route[20]![2];
  const trailer = { id: 3, number: 3, kind: 'tipper', takes: true, leaves: 1 } as const;

  it('stays at the scale until another truck has the rest', () => {
    const segments = [segment('drive', 0, 1000, 0, half), segment('check', 1000, 2000, half), segment('unload_rest', 2000, 9000, half), segment('drive', 9000, 10_000, half, drive)];
    const { stages } = planOf({ legs: [leg], segments, trailer, tonnes: 28 }, road, 0)!;
    expect(stages.map((s) => s.kind)).toEqual(['driving', 'check', 'driving']);
    // 28 tonnes of cargo, and the truck with its trailer. The limit is 40.
    expect(stages[1]).toMatchObject({ startsAt: 1000, endsAt: 9000, tonnes: 43, isTooHeavy: true });
    expect(planOf({ legs: [leg], segments: segments.map((s, i) => (i === 2 ? { ...s, endsAt: 2_000_000 } : s)), trailer, tonnes: 28 }, road, 0, 12)!.stages[1]!.helpAt).toBe(2_000_000 - 75_000);
    const light = planOf({ legs: [leg], segments: [segments[0]!, segments[1]!, segment('drive', 2000, 3000, half, drive)], tonnes: 20 }, road, 0)!;
    expect(light.stages[1]).toMatchObject({ tonnes: 35, isTooHeavy: false });
  });

  it('weighs only what is on the truck', () => {
    const legs = [{ ...leg, loaded: false }, leg];
    const of = (segments: Segment[], now: number) => planOf({ legs, segments, trailer, tonnes: 28 }, road, now)!.stages.filter((s) => s.kind === 'check').map((s) => s.tonnes);
    const empty = [segment('drive', 0, 1000, 0, half), segment('check', 1000, 2000, half), segment('drive', 2000, 3000, half, drive)];
    const loaded = [segment('drive', 3000, 4000, 0, half), segment('check', 4000, 5000, half), segment('unload_rest', 5000, 6000, half), segment('drive', 6000, 7000, half, drive / 1.5), segment('check', 7000, 8000, drive / 1.5), segment('drive', 8000, 9000, drive / 1.5, drive)]
      .map((s) => ({ ...s, leg: 1 }));
    expect(of([...empty, ...loaded], 1500)).toEqual([15]);
    // Another truck has the rest after the first check, so at the second one it is exactly at the limit.
    expect(of([...empty, ...loaded], 4500)).toEqual([43, 40]);
  });

  it.each(['check', 'repair', 'wait', 'break', 'refuel'] as const)('stays on the same road when a %s comes', (kind) => {
    const at = route[20]![2] + 1234;
    const way = (...segments: Segment[]) => planOf({ legs: [leg], segments, trailer, tonnes: 20 }, road, 0)!;
    const before = way(segment('drive', 0, 9000, 0, drive));
    const after = way(segment('drive', 0, 4000, 0, at), segment(kind, 4000, 5000, at), segment('drive', 5000, 10_000, at, drive));
    expect(isSameWay(before.route, after.route)).toBe(true);
    expect(after.stages.map((s) => [s.from, s.to])).toEqual([[0, at], [at, at], [at, drive]]);
  });

  it('changes it, and is loaded at the same place without driving away', () => {
    const segments = [segment('swap', start, start + 20_000, 0), segment('load', start + 20_000, start + 40_000, 0), segment('drive', start + 40_000, start + 400_000, 0, drive)];
    const { stages } = planOf({ legs: [leg], segments, trailer }, road, start, 4, 'curtain')!;
    expect(stages[0]).toMatchObject({ kind: 'swap', takes: 'tipper', leaves: 'curtain' });
    const { film, course } = ride({ stages: () => stages }, 38);
    expect(film.every((f) => f.isStanding)).toBe(true);
    expect(course.stop!.stage.kind).toBe('loading');
    const { movers } = layoutOf(stages[0]!, open.road, 'curtain', 1);
    const sizes = (since: number) => movers.map((m) => moverAt(m, { since, left: null, help: Infinity, rest: 20 - since, gone: 0 }, 0, 0).size);
    expect([sizes(2), sizes(18)]).toEqual([[1, 0], [0, 1]]);
  });
});

describe('a service at the beginning of a trip', () => {
  /** A bend to the right for 300 metres, and then a straight road. */
  const bent = createPath(Array.from({ length: 400 }, (_, i): RoutePoint => {
    const long = i * 20;
    const [turn, radius] = [Math.min(1.5, long / 200), 200];
    const [east, north] = [radius * Math.sin(turn) + Math.max(0, long - 300) * Math.cos(turn), -radius * (1 - Math.cos(turn)) - Math.max(0, long - 300) * Math.sin(turn)];
    return [14 + east / (111_195 * Math.cos((50 * Math.PI) / 180)), 50 + north / 111_195, long * 40];
  }));
  const standsAt = (kind: 'service' | 'loading') => {
    const course = new Course(bent, { stages: () => [{ kind, startsAt: 0, endsAt: 900_000, from: 0, to: 0 }] }, () => open, null);
    course.advance(1000, 0);
    return course.stop!.at;
  };

  it('is at a straight part of the road, because a building does not bend', () => {
    const turns = (at: number) => { const [a, b] = [spotAt(bent, Math.max(0, at - 6)), spotAt(bent, at + 6)]; return Math.abs(Math.atan2(a.dx * b.dz - a.dz * b.dx, a.dx * b.dx + a.dz * b.dz)); };
    expect(turns(standsAt('loading'))).toBeGreaterThan(0.3);
    expect(turns(standsAt('service'))).toBeLessThan(0.125);
  });
});

describe('what stands at the road', () => {
  const stage = (kind: RideStage['kind'], cause?: string): RideStage => ({ kind, cause, startsAt: 0, endsAt: 1, from: 0, to: 0 });
  const causes = ['jam', 'burning_car', 'lost_load', 'fallen_tree', 'animals', 'burst_pipe', 'bridge_joint', 'night_works', 'demonstration', 'film_team', 'slow_transport'];
  const layouts = (['break', 'rest', 'refuel', 'check', 'repair', 'loading', 'unloading', 'service'] as const).map((kind) => layoutOf(stage(kind), open.road, 'curtain', 1)).concat(causes.map((c) => layoutOf(stage('trouble', c), open.road, 'curtain', 1)));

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

  it('fills the road behind the truck after it has stopped, and none of them drives into it', () => {
    const { movers } = layoutOf(stage('trouble', 'jam'), open.road, null, 1);
    const later = movers.filter((m) => m.way === 'behind');
    const at = (since: number, gone = 0) => later.map((m) => moverAt(m, { since, left: gone ? 5 : null, help: Infinity, rest: 9, gone }, 0, 11));
    expect(at(-1).every((m) => m.size === 0)).toBe(true);
    expect(at(60).every((m, i) => m.size === 1 && m.ahead === later[i]!.ahead)).toBe(true);
    for (let since = 0; since < 30; since += 0.5) for (const [i, m] of at(since).entries()) if (later[i]!.side > -1) expect(m.ahead).toBeLessThan(-9);
    for (const gone of [5, 20, 100]) at(60, gone).forEach((m, i) => expect(m.ahead).toBeLessThan(later[i]!.ahead + gone));
  });

  it('has a crane that never drops or drags a container', () => {
    const { movers } = layoutOf(stage('loading'), open.road, 'container', 1);
    const box = movers.find((m) => m.prop === 'container')!;
    const clock = { since: 9, left: null, help: Infinity, rest: 99, gone: 0 };
    let last = moverAt(box, clock, 0, 0);
    for (let t = 0.05; t < 60; t += 0.05) {
      const next = moverAt(box, clock, t, 0);
      expect(Math.hypot(next.side - last.side, next.up! - last.up!)).toBeLessThan(0.2);
      // It only goes to the side when it hangs higher than the lower container of the stack.
      if (Math.abs(next.side - last.side) > 0.002) expect(next.up).toBeGreaterThan(2.5);
      last = next;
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

  it('shows the workshop of the right level, and nobody else parks there', () => {
    const minutes = (long: number) => planOf({ legs: [{ fromPlace: null, toPlace: null, routeId: 'r', meters: 1, loaded: false }], segments: [{ kind: 'service', leg: 0, startsAt: 0, endsAt: (long * minute) / 4, driveFrom: 0, driveTo: 0 }], trailer: null }, new Map([['r', route]]), 1, 4)!.stages[0]!;
    expect([60, 45, 30].map((m) => minutes(m).level)).toEqual([1, 2, 3]);
    const layout = layoutOf(minutes(45), open.road, 'curtain', 1);
    expect(layout.props.map((p) => p.prop)).toContain('workshop2');
    expect(layout.props.some((p) => p.prop.startsWith('lorry'))).toBe(false);
    // On a bridge there is no room for it, but the truck still has no breakdown.
    expect(layoutOf(minutes(45), open.road, 'curtain', 1, false)).toMatchObject({ props: [], hasWarning: false, helper: null });
  });

  it('lets the service truck stand behind the broken one, with its cones behind it', () => {
    const own = { kind: 'own', name: 'Helper' } as const;
    const layoutFor = (more: Partial<RideStage>, trailer: string | null = 'curtain') => layoutOf({ ...stage('repair'), ...more }, open.road, trailer, 1);
    expect(layoutFor({ helpAt: null }).helper).toBeNull();
    const { helper, movers } = layoutFor({ helpAt: 0, isQuick: false });
    expect(helper).toMatchObject({ look: { kind: 'cheap' } });
    // The trailer ends 7.5 metres behind the origin of the truck, and the service truck begins 3.3 metres ahead of its own.
    expect(helper!.ahead + 3.3).toBeLessThan(-7.5 - 6);
    expect(movers.filter((m) => m.prop === 'cone' && m.ahead < helper!.ahead - 4)).toHaveLength(3);
    expect([layoutFor({ helpAt: 0 }).helper!.look.kind, layoutFor({ helpAt: 0, help: own }).helper!.look]).toEqual(['quick', own]);
  });

  it('helps a van and a truck without a trailer as near as a long one', () => {
    for (const [cause, ends] of ['flat_tyre', 'battery', 'belt'].flatMap((c) => [[c, [2.3, -2.9]], [c, [4.8, -1.9]], [c, [4.8, -7.5]]] as const)) {
      const { helper, movers } = layoutOf({ ...stage('repair'), cause, helpAt: 0 }, open.road, null, 1, true, ends);
      const [front, back] = ends;
      const name = `${cause} ${ends.join()}`;
      expect(helper!.ahead - back, name).toBeCloseTo(-15);
      // He works beside the vehicle or right in front of it, and one cone stands beside its front end and one ahead of it.
      expect(helper!.work.ahead - front, name).toBeLessThan(0.7);
      expect(helper!.work.ahead, name).toBeGreaterThan(back);
      expect(movers.filter((m) => m.prop === 'cone' && m.ahead > back).map((m) => m.ahead > front), name).toEqual([false, true]);
    }
  });

  it('lets a queue drive off from the front', () => {
    const { movers } = layoutOf(stage('trouble', 'jam'), open.road, null, 1);
    const [first, last] = [movers.findLast((m) => m.side > -1 && m.way === 'queue')!, movers[0]!];
    const clock = { since: 50, left: 1.5, help: Infinity, rest: -1.5, gone: 0 };
    expect(moverAt(first, clock, 0, 11).ahead).toBeGreaterThan(first.ahead);
    expect(moverAt(last, clock, 0, 11).ahead).toBe(last.ahead);
  });

  it('sends the other truck to a scale over the slip road, and the forklift only after it', () => {
    const [lorry, forklift] = layoutOf({ ...stage('check'), isTooHeavy: true, helpAt: 0 }, open.road, null, 1).movers as [Mover, Mover];
    const at = (mover: Mover, help: number) => moverAt(mover, { since: 9, left: null, help, rest: 99, gone: 0 }, 0, 0);
    expect([at(lorry, 20).size, at(forklift, 1).size]).toEqual([0, 0]);
    expect(at(lorry, 10).side).toBe(0);
    expect(at(lorry, -1)).toMatchObject({ ahead: -32, size: 1 });
    expect(at(lorry, -1).side).toBeCloseTo(9, 0);
    for (let t = 3; t < 60; t += 0.25) expect(at(forklift, -t).ahead).toBeGreaterThan(-27);
    expect(at(forklift, -5).size).toBe(1);
  });
});

