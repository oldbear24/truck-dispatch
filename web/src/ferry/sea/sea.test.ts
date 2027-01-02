import { Box3, type Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Model } from '../../garage/models/model';
import { breakerSize, createIcebreaker } from './breaker';
import { createFerry, createLighthouse, deck, ferrySize, othersOn, ownStand } from './ship';

const boxOf = (model: Model) => { const { min, max } = model.box; return { long: max.x - min.x, wide: max.z - min.z, model }; };

describe('the ferry in 3D', () => {
  const ferry = createFerry('Merituuli', 'Travemünde – Helsinki');
  it('is as large as she says, lies in the water, and every corner of her is a number', () => {
    const { min, max } = ferry.box;
    expect([max.x - min.x, max.z - min.z].map(Math.round)).toEqual([expect.closeTo(ferrySize.long, -1), expect.closeTo(ferrySize.wide + 3, -1)]);
    expect(min.y).toBeLessThan(-4);
    expect(max.y).toBeGreaterThan(40);
    expect([...(ferry.body as Mesh).geometry.getAttribute('position').array].every(Number.isFinite)).toBe(true);
  });
  it('is not too much for a picture', () => expect((ferry.body.geometry.getIndex()?.count ?? 0) / 3).toBeLessThan(60_000));

  it('has room for everybody: nobody stands in the house, over the rail, in another one or in the own place', () => {
    for (const crossing of [0, 1, 7, 29_980_920]) {
      const all = othersOn(crossing, 17);
      expect(all.length).toBeGreaterThan(12);
      const boxes = [{ at: ownStand, vehicle: { model: 'heavy' as const }, trailer: null }, ...all].map(({ at, vehicle, trailer }) => {
        const { long, wide, model } = boxOf(Model.of(vehicle, trailer));
        model.dispose();
        return new Box3(new Vector3(at.x - Math.max(long, trailer ? 0 : 16.6) / 2, 0, at.z - wide / 2), new Vector3(at.x + Math.max(long, trailer ? 0 : 16.6) / 2, 4, at.z + wide / 2));
      });
      for (const [i, a] of boxes.entries()) {
        expect(a.max.x, `${i} stands in the house`).toBeLessThan(-7);
        expect(a.min.x, `${i} stands in the ramp`).toBeGreaterThan(-95.5);
        expect(Math.max(Math.abs(a.min.z), Math.abs(a.max.z)), `${i} stands in the rail`).toBeLessThan(12.5);
        for (const [k, b] of boxes.entries()) if (k > i) expect(a.intersectsBox(b), `${i} and ${k}`).toBe(false);
      }
    }
  }, 30_000);
  it('has other vehicles on each crossing, and always the same ones on one', () => {
    expect(othersOn(5, 6)).toEqual(othersOn(5, 6));
    expect(JSON.stringify(othersOn(5, 6))).not.toBe(JSON.stringify(othersOn(6, 6)));
  });
  it('has an icebreaker that is closed, heavy and not too detailed', () => {
    const breaker = createIcebreaker();
    const { min, max } = breaker.box;
    expect(max.x - min.x).toBeGreaterThan(breakerSize.long - 2);
    expect(max.x - min.x).toBeLessThan(breakerSize.long + 4);
    expect(max.z - min.z).toBeLessThan(breakerSize.wide + 4);
    expect(min.y).toBeLessThan(-5);
    expect((breaker.body.geometry.getIndex()?.count ?? 0) / 3).toBeLessThan(28_000);
    breaker.dispose();
  });
  it('has a deck above the highest waves, and comes past a lighthouse on a rock', () => {
    expect(deck).toBeGreaterThan(10);
    const light = createLighthouse();
    expect(light.box.min.y).toBeLessThan(0);
    expect(light.box.max.y).toBeGreaterThan(30);
  });
});
