import { describe, expect, it } from 'vitest';
import { planeSizeAt, seenSize } from './faraway';

describe('a plane far away', () => {
  it('has its real size near by, and grows slowly without a jump', () => {
    expect([0, 300, 1800].map((far) => seenSize(far, 1800, 2.4))).toEqual([1, 1, 1]);
    for (let far = 0, last = 1; far < 20_000; far += 25) { const now = seenSize(far, 1800, 2.4); expect(now - last).toBeLessThan(0.02); expect(now).toBeGreaterThanOrEqual(last); last = now; }
    expect(seenSize(50_000, 1800, 2.4)).toBe(2.4);
  });
  it('never looks larger than one that is nearer', () => {
    const inPicture = (far: number) => seenSize(far, 1800, 2.4) / far;
    for (let far = 100; far < 30_000; far += 100) expect(inPicture(far + 100)).toBeLessThanOrEqual(inPicture(far) + 1e-12);
  });
  it('is never larger than the others while it stands on the ground', () => {
    for (const far of [100, 3000, 40_000]) expect(planeSizeAt(far, 0)).toBe(1);
    expect(planeSizeAt(900, 4000)).toBe(1);
    expect(planeSizeAt(40_000, 4000)).toBeCloseTo(2.4);
    // It grows with its height, and not at once when its wheels leave the runway.
    for (let up = 0, last = 1; up < 400; up += 5) { const now = planeSizeAt(40_000, up); expect(now - last).toBeLessThan(0.04); last = now; }
  });
});
