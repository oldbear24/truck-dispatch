import { describe, expect, it } from 'vitest';
import { plotSize } from './plan';
import { buildingKinds, craneHeight, heightOf } from './plots';
import { craneAt, round, workersAt, type Working } from './work';

const every = Array.from({ length: round * 10 }, (_, i) => i / 10);
const sites = buildingKinds.flatMap((kind) => ([1, 2, 3] as const).flatMap((level) => ([1, 2, 3] as const).map((step): Working => ({ kind, level: (level - 1) as 0 | 1 | 2, site: { level, step } }))));

describe('the crane', () => {
  it('never lets its load through the ground or into the building', () => {
    for (const plot of sites) {
      const top = craneHeight(plot.kind, plot.site.level);
      for (const s of every) {
        const { cable, turn, reach } = craneAt(plot, s);
        const low = top - cable - 1.4; // the load below the hook
        expect(low).toBeGreaterThan(0);
        if (plot.site.step === 3 && turn < 30 && reach > 7.5) expect(low).toBeGreaterThan(heightOf(plot.kind, plot.site.level));
      }
    }
  });

  it('turns slowly, without jumps, and begins again where it ended', () => {
    const [plot] = sites;
    every.forEach((s) => {
      const [a, b] = [craneAt(plot!, s), craneAt(plot!, s + 0.1)];
      expect(Math.abs(a.turn - b.turn)).toBeLessThan(1.6);
      expect(Math.abs(a.cable - b.cable)).toBeLessThan(0.7);
    });
  });
});

it('keeps the workers on their plot', () => {
  for (const plot of sites) {
    for (const s of every) for (const { x, y, z } of workersAt(plot, s)) {
      expect(Math.abs(x)).toBeLessThan(plotSize.width / 2);
      expect(Math.abs(z)).toBeLessThan(plotSize.depth / 2);
      expect(y).toBeGreaterThanOrEqual(0);
    }
  }
}, 30_000);
