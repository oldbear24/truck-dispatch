import { expect, it } from 'vitest';
import { puffsAt, smokeOf } from './smoke';

it('comes only from an engine that nobody has cared for', () => {
  expect([undefined, 100, 60, 30].map((engine) => smokeOf(engine === undefined ? {} : { condition: { engine } }))).toEqual([0, 0, 0, 0]);
  expect(smokeOf({ condition: { engine: 5 } })).toBe(1);
  expect(smokeOf({ condition: { engine: 0, body: 100 } })).toBe(1);
  expect(puffsAt(3, 20, 0)).toEqual([]);
});

it('stays behind the truck, gets larger and thinner, and never jumps while one can see it', () => {
  for (const speed of [0, 22]) {
    let before = puffsAt(10, speed, 1);
    for (let t = 10; t < 14; t += 1 / 60) {
      const now = puffsAt(t, speed, 1);
      now.forEach((p, i) => {
        expect(p.behind).toBeGreaterThan(0);
        expect(p.thick).toBeLessThanOrEqual(0.73);
        const old = before[i]!;
        // A puff that begins again does so out of sight.
        if (p.behind < old.behind - 0.01 || p.wide < old.wide - 0.01) expect(Math.max(p.thick, old.thick)).toBeLessThan(0.08);
        else expect(p.behind - old.behind).toBeLessThan(0.5);
      });
      before = now;
    }
    const last = puffsAt(20, speed, 1).filter((p) => p.wide > 3);
    expect(last.every((p) => p.thick < 0.35)).toBe(true);
  }
});
