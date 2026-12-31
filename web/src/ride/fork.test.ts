import { describe, expect, it } from 'vitest';
import type { RoutePoint } from '../api';
import { createPath } from './path';
import { Road } from './road';
import type { Land, Line } from './tiles';
import { boxOf } from './tiles';
import { carsAt } from './traffic';

/** A straight way to the east, on a road with two halves up to a sample, and on a narrow one from there. */
const route: RoutePoint[] = [[14, 50, 0], [14.2, 50, 600_000]];
const path = createPath(route);
const end = 400;
const part = (kind: Line['kind'], from: number, to: number): Line => { const points = [path.x[from]!, path.z[from]!, path.x[to]!, path.z[to]!]; return { kind, points, box: boxOf(points), isBridge: false, isTunnel: false }; };
const land: Land = { areas: [], lines: [part('motorway', 0, end), part('road', end, path.count - 1)], towns: [] };

describe('where two halves become one road', () => {
  const road = new Road(path, [], () => [land]);
  const edges = Array.from({ length: 60 }, (_, k) => road.profileOf(end - 30 + k));

  it('the green strip closes first, and then the other half joins the own one', () => {
    const [first, last] = [edges[0]!, edges.at(-1)!];
    expect(first.left - first.middle).toBeGreaterThan(2.5);
    expect(last.far).toBeCloseTo(last.left, 5);
    for (const [k, { far, middle, left }] of edges.entries()) {
      // As long as there is green between them, the other half is as wide as ever. So it never ends as a point in the grass.
      if (left - middle > 0.6) expect(middle - far, `${k}`).toBeGreaterThan(9);
      expect(far).toBeLessThanOrEqual(middle + 1e-9);
      expect(middle).toBeLessThanOrEqual(left + 1e-9);
      if (k) expect(Math.abs(far - edges[k - 1]!.far)).toBeLessThan(2.2);
    }
  });

  it('cars go softly from their half to the other lane, and none of them jumps', () => {
    const at = end - 40;
    const kindAt = (i: number) => (i < end ? 'motorway' as const : i < end + 6 ? 'ramp' as const : 'road' as const);
    for (let t = 0; t < 12; t += 1 / 20) {
      const [a, b] = [t, t + 1 / 20].map((s) => new Map(carsAt(at, 50 + s, kindAt).filter((car) => car.way < 0).map((car) => [car.id, car] as const))) as [Map<number, ReturnType<typeof carsAt>[number]>, Map<number, ReturnType<typeof carsAt>[number]>];
      for (const [id, car] of b) { const old = a.get(id); if (old && Math.abs(old.ahead - car.ahead) < 3) expect(Math.abs(old.side - car.side)).toBeLessThan(1.6); }
    }
  });
});
