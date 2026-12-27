import { describe, expect, it } from 'vitest';
import { plans } from './models/plans';
import { fitDistance, highest, lowest, placeAround, truckView, yardView } from './view';

const views = [truckView, ...Object.values(plans).map(yardView)];

describe('camera', () => {
  it('moves back on narrow screens so that everything fits', () => {
    expect(fitDistance(10, 32, 0.6)).toBeGreaterThan(fitDistance(10, 32, 1));
    expect(fitDistance(10, 32, 1)).toBeGreaterThan(fitDistance(10, 32, 2));
  });

  it('stays above its lowest height from every allowed distance', () => {
    for (const view of views) {
      for (let d = view.nearest; d <= view.farthest; d += 0.5) {
        const angle = lowest(view, d);
        expect(angle).toBeLessThan(highest);
        expect(placeAround(view.target, 200, angle, d)[1]).toBeGreaterThanOrEqual(view.clear - 1e-6);
      }
    }
  });

  it('starts from an allowed place', () => {
    for (const view of views) {
      expect(view.above).toBeGreaterThan(lowest(view, view.nearest * 1.5));
      expect(view.nearest).toBeLessThan(view.farthest);
    }
  });
});
