import { expect, test } from 'vitest';
import type { Strand } from './net';
import { coachLong, placeTrains, wheelsAt } from './trains';

/** A railway beside the road, from points in the land. */
function track(points: readonly (readonly [number, number])[], more: Partial<Strand> = {}): Strand {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
  return { kind: 'rail', x: points.map((p) => p[0]), z: points.map((p) => p[1]), along, side: points.map(() => 40), hidden: new Uint8Array(points.length), over: [], ...more } as unknown as Strand;
}
const straight = Array.from({ length: 40 }, (_, i) => [i * 10, 0] as const);
const bend = (reach: number) => Array.from({ length: 60 }, (_, i) => [Math.sin((i * 8) / reach) * reach, (1 - Math.cos((i * 8) / reach)) * reach] as const);

test('all coaches of a train hang together, also in a bend, and stand on the track', () => {
  const coaches = placeTrains([track(bend(220))]);
  expect(coaches.length).toBeGreaterThan(5);
  expect(coaches.length % 6).toBe(0);
  coaches.forEach((c, k) => {
    for (const [x, z] of [c.front, c.back]) expect(Math.abs(Math.hypot(x, z - 220) - 220)).toBeLessThan(0.2);
    if (k % 6) expect(Math.hypot(c.x - coaches[k - 1]!.x, c.z - coaches[k - 1]!.z)).toBeCloseTo(coachLong, 0);
  });
  expect(Math.hypot(coaches[0]!.front[0] - coaches[0]!.back[0], coaches[0]!.front[1] - coaches[0]!.back[1])).toBeCloseTo(2 * wheelsAt, 1);
});

test('a train is there as a whole or not at all', () => {
  expect(placeTrains([track(straight)])).toHaveLength(18);
  const hidden = new Uint8Array(40);
  hidden[5] = 1;
  expect(placeTrains([track(straight, { hidden })])).toHaveLength(12);
  // Two tracks beside each other, a bridge over the road, and a bend that is too tight
  expect(placeTrains([track(straight), track(straight.map(([x, z]) => [x, z + 1] as const))])).toHaveLength(18);
  expect(placeTrains([track(straight, { over: [6] })])).toHaveLength(12);
  expect(placeTrains([track(bend(30))])).toHaveLength(0);
});
