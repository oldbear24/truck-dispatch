import { describe, expect, it } from 'vitest';
import type { Points } from '../ride/tiles';
import { Grid } from './grid';

describe('a line on the grid', () => {
  it('fills exactly the cells that are near to it, also when it is long and slanted', () => {
    const points = [120, 80, 1710, 1490, 300, 1800] as unknown as Points;
    const grid = new Grid(2000, 5);
    grid.line(points, 40, 1);
    const far = (x: number, z: number) => Math.min(...[0, 2].map((i) => {
      const [ax, az, bx, bz] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
      return Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z);
    }));
    const wrong: number[][] = [];
    for (let x = 2.5; x < 2000; x += 5) for (let z = 2.5; z < 2000; z += 5) { const d = far(x, z); if (Math.abs(d - 40) > 1e-6 && (d < 40) !== (grid.at(x, z) === 1)) wrong.push([x, z]); }
    expect(wrong).toEqual([]);
  });
});
