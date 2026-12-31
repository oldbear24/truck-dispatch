import { describe, expect, it } from 'vitest';
import { drops, flakes, halo, lampsAre, pool, setLamps, setWeather, under } from './materials';

describe('another light for one picture', () => {
  const look = () => JSON.stringify([lampsAre(), halo.opacity, halo.visible, pool.opacity, pool.visible, pool.color.getHex(), drops.color.getHex(), flakes.color.getHex()]);

  it('is there while it is drawn, and gone afterwards', () => {
    setLamps(0);
    setWeather(0.5, 0, [0.4, 0.5, 0.6]);
    const before = look();
    let during: unknown;
    under({ lamps: 1, snow: 0, wet: 1, sky: [0, 0, 0] }, () => { during = [lampsAre(), halo.visible, pool.color.r]; });
    expect(during).toEqual([1, true, 1]);
    expect(look()).toBe(before);
  });

  it('is gone also when the picture fails', () => {
    setLamps(1);
    const before = look();
    expect(() => under({ lamps: 0, snow: 0, wet: 0, sky: [0, 0, 0] }, () => { throw new Error('no card'); })).toThrow('no card');
    expect(look()).toBe(before);
  });
});
