import { describe, expect, it } from 'vitest';
import { awayBy, birdBehind, eyeAbove, liftOver, turned } from './bird';
import { Seen } from './camera';

describe('the view from above', () => {
  const start = birdBehind(1, 0, 1.6);

  it('begins behind the truck and above it', () => {
    const [x, y] = awayBy(start);
    expect(x).toBeLessThan(-40);
    expect(y).toBeGreaterThan(30);
  });

  it('never goes below the road, over the top, too close, or to where no land is loaded', () => {
    for (const reach of [540, 420, 340]) for (const [down, times] of [[9999, 99], [-9999, 0.001]] as const) {
      const bird = turned(start, 500, down, times, reach);
      const [x, y, z] = awayBy(bird);
      expect(y).toBeGreaterThan(5);
      expect(bird.tilt).toBeLessThan(Math.PI / 2);
      expect(bird.far).toBeGreaterThan(20);
      expect(Math.hypot(x, z)).toBeLessThan(reach * 0.6);
    }
  });

  it('rises over a hill below it, and over one between it and the truck', () => {
    const away = [-60, 20, 0] as const;
    expect(liftOver(away, () => 0, false)).toBe(0);
    expect(20 + liftOver(away, (x) => (x < -50 ? 40 : 0), false)).toBeGreaterThanOrEqual(47);
    const ridge = (x: number) => (x < -25 && x > -45 ? 30 : 0);
    const high = 20 + liftOver(away, ridge, false);
    for (const x of [-26, -30, -40]) expect(1.2 + ((high - 1.2) * -x) / 60).toBeGreaterThan(24);
    // In a tunnel, the truck is hidden anyway, so the camera only stays out of the land.
    expect(liftOver(away, ridge, true)).toBe(0);
    expect(liftOver(away, () => -Infinity, false)).toBe(0);
  });

  it('knows what lies in the picture, also below the camera', () => {
    for (const tilt of [0.2, 0.6, 1, 1.35]) {
      const away = awayBy({ ...start, tilt });
      const seen = new Seen([eyeAbove(away[0], away[2], away[1], away, 1.6)]);
      expect([seen.hasThing(0, 0), seen.hasThing(200, 0)]).toEqual([true, true]);
      if (tilt > 1.3) expect(seen.hasThing(away[0] - 15, away[2])).toBe(true);
    }
  });
});
