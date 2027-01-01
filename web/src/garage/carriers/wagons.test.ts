import { describe, expect, it } from 'vitest';
import { wagonLong } from '../../lines/way';
import { buildWagon } from './build';
import { wagonKinds, wagonPaint } from './wagons';

const look = (kind: (typeof wagonKinds)[number], load: string | null = '#8a5a34') => ({ kind, paint: wagonPaint[kind], load, number: '31 54 456 1 204-7' });

describe.each(wagonKinds)('a %s wagon', (kind) => {
  const [full, small, empty] = [buildWagon(look(kind)), buildWagon(look(kind), true), buildWagon(look(kind, null))];
  const ends = (p: readonly number[], axis: number) => { let [low, high] = [Infinity, -Infinity]; for (let i = axis; i < p.length; i += 3) [low, high] = [Math.min(low, p[i]!), Math.max(high, p[i]!)]; return [low, high] as const; };

  it('fits between its neighbours, on its rails and below a bridge', () => {
    const [[x0, x1], [y0, y1], [z0, z1]] = [0, 1, 2].map((axis) => ends(full.body.position, axis)) as [readonly [number, number], readonly [number, number], readonly [number, number]];
    expect(x1 - x0).toBeGreaterThan(wagonLong - 0.4);
    expect(x1 - x0).toBeLessThan(wagonLong + 0.2);
    expect(Math.abs(y0)).toBeLessThan(0.1);
    expect(y1).toBeLessThan(4.9);
    expect(z1 - z0).toBeLessThan(3.15);
  });
  it('is small enough, and much smaller for the map', () => {
    // Only the first few of a train are shown so near, see `shownWagons`.
    expect(full.body.index.length / 3).toBeLessThan(kind === 'cars' ? 10_500 : 8500);
    expect(small.body.index.length / 3).toBeLessThan(1700);
  });
  it('shows if something is on it', () => expect(JSON.stringify([full.body.color, full.body.glow, full.body.position.length])).not.toBe(JSON.stringify([empty.body.color, empty.body.glow, empty.body.position.length])));
  it('turns its outside to the one who looks at it', () => {
    const { position: p, index } = full.body;
    let volume = 0;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index[i + k]! * 3) as [number, number, number];
      volume += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6;
    }
    expect(volume).toBeGreaterThan(8);
    for (const v of [...p, ...full.body.normal]) if (!Number.isFinite(v)) throw new Error('a corner is not a number');
  });
});
