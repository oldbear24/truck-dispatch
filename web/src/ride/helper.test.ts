import { describe, expect, it } from 'vitest';
import { fitterAt, type Helper, helperAt, mechanicAt, sideOf, workAt } from './helper';

const helper: Helper = { look: { kind: 'own' }, ahead: -22.5, side: 3.1, work: workAt('flat_tyre', 3.1, [4.8, -7.5]) };
/** The help is there for 100 seconds until the broken truck goes on. */
const at = (second: number) => ({ help: -second, rest: 100 - second, left: second > 100 ? second - 100 : null });

describe('a service truck', () => {
  it('comes from behind on the lane, stands beside it, and leaves before the broken one goes on', () => {
    expect(helperAt(helper, at(-20)).isThere).toBe(false);
    const coming = helperAt(helper, at(-5));
    expect(coming.isThere && coming.ahead).toBeLessThan(-40);
    expect(sideOf(helper, coming.ahead, false)).toBeLessThan(0.5);
    expect(helperAt(helper, at(30))).toMatchObject({ ahead: -22.5, isParked: true });
    expect(sideOf(helper, -22.5, false)).toBeCloseTo(3.1);
    expect(helperAt(helper, at(101)).isThere).toBe(false);
  });

  it('never drives backwards, and never jumps', () => {
    let last = helperAt(helper, at(-11)).ahead;
    for (let t = -10.9; t < 100; t += 0.1) {
      const { ahead } = helperAt(helper, at(t));
      expect(ahead).toBeGreaterThanOrEqual(last - 1e-6);
      expect(ahead - last).toBeLessThan(3.5);
      last = ahead;
    }
  });

  it('is beside the broken truck when it goes past it', () => {
    // Its front end is 3.3 metres ahead of its origin, and the trailer ends 7.5 metres behind that of the broken one.
    expect(sideOf(helper, -7.5 - 3.3, true)).toBeLessThan(0.35);
  });
});

describe('the mechanic', () => {
  it('sits in the cab at first and in the end, and works for most of the time in between', () => {
    expect([mechanicAt(helper, at(0)), mechanicAt(helper, at(95))]).toEqual([null, null]);
    const all = Array.from({ length: 880 }, (_, i) => mechanicAt(helper, at(2 + i / 10)));
    expect(all.filter((p) => p?.doing === 'work').length).toBeGreaterThan(400);
    expect(all.every((p, i) => !p || !all[i - 1] || Math.hypot(p.ahead - all[i - 1]!.ahead, p.side - all[i - 1]!.side) < 0.4)).toBe(true);
  });

  it('never walks through the vehicles, and is at work in time when there is little of it', () => {
    for (const cause of ['flat_tyre', 'battery', 'belt']) for (const long of [30, 60, 300]) {
      const plan = { ...helper, work: workAt(cause, 3.1, [4.8, -7.5]) };
      const poses = Array.from({ length: long * 5 }, (_, i) => mechanicAt(plan, { help: -i / 5, rest: long - i / 5, left: null })).filter((p) => p !== null);
      expect(poses.some((p) => p.doing === 'work'), `${cause} ${long}`).toBe(true);
      for (const { ahead, side } of poses) expect((ahead > -7.6 && ahead < 4.9 && Math.abs(side - 3.1) < 1.25) || (ahead > -26 && ahead < -19 && Math.abs(side - 3.2) < 1.2), `${cause} ${ahead} ${side}`).toBe(false);
    }
  });
});

describe('the mechanic in the workshop', () => {
  it('works in front of the truck, and is out of its way before it drives off', () => {
    const fitter = { side: 9, work: workAt(null, 9, [4.8, -7.5]) };
    const at = (rest: number) => fitterAt(fitter, { rest, left: rest < 0 ? -rest : null });
    expect(at(60)).toMatchObject({ doing: 'work', side: 8.65 });
    expect(at(3).side - 9).toBeGreaterThan(2);
    expect(at(-5)).toEqual(at(1));
    for (let rest = 10; rest > -2; rest -= 0.1) expect(Math.hypot(at(rest).side - at(rest - 0.1).side, at(rest).ahead - at(rest - 0.1).ahead)).toBeLessThan(0.2);
  });
});
