import { describe, expect, it } from 'vitest';
import { examplePlots } from '../examples';
import { plotSize } from './buildings';
import { inFrontOf, type Place, placeLength, placeWidth, plans, takenPlaces, truckPlaces, type YardSize } from './plans';
import { fitPlot } from './yard';

type Area = { x: [number, number]; z: [number, number] };

/** Ground that a turned rectangle covers. `long` is its size along X before turning. */
function area({ x, z, turn }: Place, long: number, deep: number): Area {
  const [w, d] = Math.abs(turn) === 90 ? [deep, long] : [long, deep];
  return { x: [x - w / 2, x + w / 2], z: [z - d / 2, z + d / 2] };
}
const overlap = (a: Area, b: Area) => a.x[0] < b.x[1] - 0.01 && b.x[0] < a.x[1] - 0.01 && a.z[0] < b.z[1] - 0.01 && b.z[0] < a.z[1] - 0.01;

describe.each(Object.keys(plans) as YardSize[])('%s yard', (size) => {
  const plan = plans[size];
  const plots = plan.plots.map((place) => area(place, plotSize.width, plotSize.depth));
  const trucks = truckPlaces(plan).map((place) => area(place, placeLength, placeWidth));

  it('has room for every plot and truck place without overlaps', () => {
    const all = [...plots, ...trucks];
    for (const [i, one] of all.entries()) {
      expect(Math.max(-one.x[0], one.x[1])).toBeLessThanOrEqual(plan.half.x);
      expect(Math.max(-one.z[0], one.z[1])).toBeLessThanOrEqual(plan.half.z);
      expect(all.slice(i + 1).some((other) => overlap(one, other))).toBe(false);
    }
  });

  it('keeps the way from the gate free', () => {
    const way: Area = { x: [plan.gate.from, plan.gate.to], z: [plan.half.z - 10, plan.half.z] };
    expect([...plots, ...trucks].some((one) => overlap(one, way))).toBe(false);
  });

  it('parks other trucks beside the own one, never on its place', () => {
    const taken = takenPlaces(plan);
    expect(taken).toHaveLength(plan.others);
    expect(new Set(taken).size).toBe(plan.others);
    expect(taken).not.toContainEqual(truckPlaces(plan)[plan.own]);
  });

  it.each(['new', 'growing', 'full'] as const)('has a %s example that fits', (example) => {
    const list = examplePlots(size, example);
    expect(list).toHaveLength(plan.plots.length);
    expect(list.map((plot) => fitPlot(plan, plot))).toEqual(list);
  });
});

it('has the sizes that were agreed', () => {
  const count = (size: YardSize) => [plans[size].plots.length, truckPlaces(plans[size]).length];
  expect([count('small'), count('medium'), count('large')]).toEqual([[3, 4], [6, 5], [10, 30]]);
});

it('allows only buildings that have room', () => {
  expect(fitPlot(plans.small, { building: 'workshop', level: 3, inWork: false }).level).toBe(2);
  expect(fitPlot(plans.small, { building: 'fuel', level: 1, inWork: true })).toEqual({ building: 'free', level: 1, inWork: false });
  expect(fitPlot(plans.large, { building: 'fuel', level: 3, inWork: false }).building).toBe('fuel');
});

it('finds the point in front of a turned plot', () => {
  const [x, z] = inFrontOf({ x: 10, z: 5, turn: -90 }, 2);
  expect([x, z].map((v) => Math.round(v * 100) / 100)).toEqual([8, 5]);
});
