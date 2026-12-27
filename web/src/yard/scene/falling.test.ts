import type { Points } from 'three';
import { expect, it } from 'vitest';
import { weatherOf } from '../outside';
import { Falling } from './falling';

it('draws nothing in dry weather, and more drops and flakes the more it rains and snows', () => {
  const falling = new Falling();
  const [rain, snow] = falling.group.children as [Points, Points];
  expect([rain.visible, snow.visible]).toEqual([false, false]);
  falling.set(weatherOf({ rain: 0.5 }));
  expect([rain.visible, snow.visible]).toEqual([true, false]);
  const some = rain.geometry.drawRange.count;
  falling.set(weatherOf({ rain: 1, snowfall: 0.2 }));
  expect(snow.visible).toBe(true);
  expect(rain.geometry.drawRange.count).toBe(some * 2);
  for (const part of [rain, snow]) {
    const position = part.geometry.getAttribute('position');
    expect(part.geometry.drawRange.count).toBeLessThanOrEqual(position.count);
    expect(position.array.every(Number.isFinite)).toBe(true);
  }
});
