import { describe, expect, it } from 'vitest';
import { carrierModels } from '../garage/carriers/look';
import { hornOf, mixOf } from './rideSound';

const all = (['train', 'plane', 'boat'] as const).flatMap((kind) => carrierModels[kind].map((model) => [kind, model] as const));

describe.each(all)('the sound of a %s, %s', (kind, model) => {
  const stands = mixOf(kind, model, 0, false);
  const fast = mixOf(kind, model, 1, false, kind === 'plane');
  it('is louder when it is fast, and never so loud that it cracks', () => {
    const sum = (m: typeof fast) => m.engine.loud + m.rush.loud + m.knocks.loud;
    expect(sum(fast)).toBeGreaterThan(sum(stands));
    expect(sum(fast)).toBeLessThan(1.2);
    for (const { engine, rush, knocks } of [stands, fast]) for (const loud of [engine.loud, rush.loud, knocks.loud]) { expect(loud).toBeGreaterThanOrEqual(0); expect(loud).toBeLessThan(0.6); }
  });
  it('has no wheels that knock while it stands', () => expect(stands.knocks.each).toBe(0));
  it('is dull and a little quieter from inside', () => {
    const inside = mixOf(kind, model, 1, true, kind === 'plane');
    expect(inside.dull).toBeLessThan(fast.dull / 4);
    expect(inside.rush.loud).toBeLessThan(fast.rush.loud);
  });
});

describe('a horn', () => {
  it('is deeper when one has bought the deep one, and a plane has none', () => {
    expect(hornOf('plane', 'air_1', false)).toEqual([]);
    for (const [kind, model] of all.filter(([k]) => k !== 'plane')) expect(hornOf(kind, model, true)[0]!).toBeLessThan(hornOf(kind, model, false)[0]! * 0.7);
    expect(hornOf('boat', 'river_1', false)[0]!).toBeLessThan(hornOf('train', 'rail_1', false)[0]!);
  });
});
