import { expect, it } from 'vitest';
import { levelAfter, recall, sharpness } from './device';

it('takes a simpler picture only when most pictures are slow', () => {
  expect(levelAfter('full', [6, 5, 90, 7, 6])).toBe('full');
  expect(levelAfter('full', [40, 38, 5, 41, 39])).toBe('light');
  expect(levelAfter('light', [30, 31, 29, 30, 200])).toBe('light');
  expect(levelAfter('light', [80, 85, 90, 82, 81])).toBe('still');
});

it('limits the points of a picture', () => {
  expect(sharpness({ width: 1280, height: 656 }, 1, 'full')).toBe(1);
  expect(sharpness({ width: 390, height: 730 }, 3, 'full')).toBe(2);
  expect(sharpness({ width: 390, height: 730 }, 3, 'light')).toBe(1);
  const large = { width: 3840, height: 2000 };
  expect(large.width * large.height * sharpness(large, 2, 'full') ** 2).toBeLessThan(3_800_000);
});

it('remembers a device for some time', () => {
  const day = 24 * 3_600_000;
  const text = JSON.stringify({ level: 'still', at: 100 * day });
  expect(recall(text, 101 * day)).toBe('still');
  expect(recall(text, 140 * day)).toBeNull();
  expect(recall(null, 0)).toBeNull();
  expect(recall('{"level":"best","at":0}', 0)).toBeNull();
  expect(recall('not json', 0)).toBeNull();
});
