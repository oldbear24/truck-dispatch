import { describe, expect, it } from 'vitest';
import { type Label, fitInto, freeCorner, labelsThatFit } from './drawing';
import type { LngLat } from './map/style';

const box = { width: 400, height: 300 };
const edge = { top: 20, right: 100, bottom: 30, left: 10 };
const kiel: LngLat = [10.13, 54.3];
const ostrava: LngLat = [18.27, 49.8];

describe('the drawing of a road', () => {
  it('fills the free part of the box without leaving it', () => {
    const at = fitInto([kiel, ostrava], box, edge);
    const [a, b] = [at(kiel), at(ostrava)];
    expect(a.x).toBeGreaterThanOrEqual(10);
    expect(a.y).toBeCloseTo(20);
    expect(b.x).toBeLessThanOrEqual(300);
    expect(b.y).toBeCloseTo(270);
    expect(a.x - 10).toBeCloseTo(300 - b.x); // in the middle
  });

  it('has north at the top and the right shape', () => {
    const at = fitInto([[10, 50], [11, 50], [10, 51]], box, edge);
    const [corner, east, north] = [at([10, 50]), at([11, 50]), at([10, 51])];
    expect(east.y).toBeCloseTo(corner.y);
    expect(north.x).toBeCloseTo(corner.x);
    // This far north, one degree of latitude is about 1.6 times as long as one of longitude.
    expect((corner.y - north.y) / (east.x - corner.x)).toBeCloseTo(1.57, 1);
  });

  it('does not blow up a short road, and survives a single place', () => {
    const at = fitInto([[10, 50], [10.1, 50]], box, edge);
    expect(at([10.1, 50]).x - at([10, 50]).x).toBeLessThan(25);
    const { x, y } = fitInto([kiel], box, edge)(kiel);
    expect([x, y].every(Number.isFinite)).toBe(true);
  });
});

describe('the names in the drawing', () => {
  const label = (text: string, x: number, y: number, width = 50): Label => ({ text, x, y, width });
  const nothing = { signs: [], road: [] };
  const shown = (names: Label[], taken: Parameters<typeof labelsThatFit>[1] = nothing) => labelsThatFit(names, taken, box).map((l) => l.text);

  it('give way to more important ones', () => {
    expect(shown([label('Kiel', 100, 100), label('Berlin', 120, 110), label('Brno', 160, 100), label('Leipzig', 120, 125)])).toEqual(['Kiel', 'Brno', 'Leipzig']);
  });

  it('are left out where they would be cut off', () => {
    expect(shown([label('Kiel', 370, 100), label('Berlin', 100, 295), label('Brno', 350, 100)])).toEqual(['Brno']);
  });

  it('do not cover the signs or the road', () => {
    const road = [{ x: 110, y: 40 }, { x: 110, y: 60 }, { x: 110, y: 80 }];
    expect(shown([label('Kiel', 200, 200), label('Berlin', 90, 60), label('Brno', 200, 60)], { signs: [label('Prague 90 km', 180, 176, 100)], road })).toEqual(['Brno']);
  });

  it('take their second place if the first one is not free, but never both', () => {
    const [right, left] = [label('Kiel', 209, 100), label('Kiel', 141, 100)];
    expect(labelsThatFit([right, left], nothing, box)).toEqual([right]);
    expect(labelsThatFit([right, left], { signs: [], road: [{ x: 230, y: 100 }] }, box)).toEqual([left]);
  });
});

describe('the corner for a small picture', () => {
  const small = { width: 100, height: 80 };
  const corner = (lines: { x: number; y: number }[][], signs: Label[] = []) => freeCorner(small, lines, signs, box);

  it('is one where no road is, also when the road has few points', () => {
    const diagonal = [{ x: 0, y: 0 }, { x: 400, y: 300 }];
    expect(corner([diagonal])).toEqual({ x: 8, y: 212 });
    expect(corner([diagonal, [{ x: 0, y: 260 }, { x: 60, y: 260 }]])).toEqual({ x: 292, y: 8 });
  });

  it('does not cover a sign', () => {
    expect(corner([], [{ text: 'Kiel', x: 300, y: 280, width: 60 }])).toEqual({ x: 8, y: 212 });
  });
});
