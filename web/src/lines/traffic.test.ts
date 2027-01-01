import { Group, Matrix4, MeshBasicMaterial } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { carPaint, carsOf, Others } from '../map3d/others';
import type { LngLat } from '../map/style';
import { loadGround, placeOf, secondTrackAt } from './ground';
import { isThere, type Movement, otherOnLand, spotOfOther } from './traffic';
import { placeAt, wayOf } from './way';

const line = wayOf(Array.from({ length: 400 }, (_, i): LngLat => [14 + i * 0.01, 50]), 285_000);
const movement = (more: Partial<Movement>): Movement => ({ id: 'x', kind: 'train', model: 'passenger', look: 3, isBack: false, isPlayer: false, parts: [{ startsAt: 100, endsAt: 200, fromMeters: 0, toMeters: 285_000 }], ...more });
beforeAll(loadGround);

describe('the others on a line', () => {
  it('are only there between their first and their last part', () => expect([99, 100, 199, 200].map((t) => isThere(movement({}), t))).toEqual([false, true, true, false]));
  it('are nowhere without a part', () => expect(isThere(movement({ parts: [] }), 5)).toBe(false));
  it('move as the server says, and look a little ahead for the barriers', () => {
    const on = otherOnLand(movement({}), line, 150);
    expect([on.head(0), on.head(10)].map(Math.round)).toEqual([142_500, 171_000]);
    expect(on.other).toEqual({ model: 'passenger', look: 3 });
  });
  it('use the same places beside the line as the own ones', () => {
    const at = placeOf('wait-meissen-up')!.at!;
    const { way } = spotOfOther(movement({ kind: 'boat', parts: [{ startsAt: 0, endsAt: 9, fromMeters: at, toMeters: at, ground: { way: 'wait-meissen-up', from: 0, to: 0 } }] }), line, 4);
    expect(placeAt(way, at)[1]).toBeLessThan(placeAt(line, at)[1]);
    expect(spotOfOther(movement({ kind: 'plane', parts: [{ startsAt: 0, endsAt: 9, fromMeters: 0, toMeters: 0, ground: { way: 'prague-5-out', from: 0, to: 1000 } }] }), line, 4).way.isGround).toBe(true);
  });
  it('drive on the second track, and change its side only softly', () => {
    for (let m = 0; m < 690_000; m += 50) { expect(Math.abs(secondTrackAt(m))).toBeLessThanOrEqual(4.6); expect(Math.abs(secondTrackAt(m + 10) - secondTrackAt(m))).toBeLessThan(0.6); }
    expect(new Set(Array.from({ length: 690 }, (_, i) => Math.sign(secondTrackAt(i * 1000 + 500)))).size).toBeGreaterThan(1);
  });
  it('have trains of one colour for people, and mixed ones for goods', () => {
    const paints = (model: string) => new Set(Array.from({ length: carsOf(model, 4).count }, (_, i) => carPaint(model, 4, i))).size;
    expect([paints('passenger'), paints('goods') > 2]).toEqual([1, true]);
  });
  it('have a jet with a tail in the colour of its company, and never more than there is room for', () => {
    const others = new Others(new MeshBasicMaterial());
    others.begin();
    for (let i = 0; i < 99; i++) for (const shape of ['jet', 'tail'] as const) others.put(shape, new Matrix4(), '#ffffff');
    others.end();
    const [body, tail] = (others.group as Group).children as unknown as { count: number; geometry: { getAttribute: (n: string) => { count: number } } }[];
    expect([body!.count, tail!.count]).toEqual([24, 24]);
    expect(tail!.geometry.getAttribute('position').count).toBeGreaterThan(30);
    expect(body!.geometry.getAttribute('position').count).toBeGreaterThan(tail!.geometry.getAttribute('position').count);
    others.dispose();
  });
});
