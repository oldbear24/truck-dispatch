import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../public${path}`, import.meta.url));

it('the manifest lists icons that are there, in their real size', () => {
  const { icons } = JSON.parse(read('/manifest.json'));
  for (const { src, sizes } of icons) {
    const picture = read(src);
    expect(`${picture.readUInt32BE(16)}x${picture.readUInt32BE(20)}`, src).toBe(sizes);
  }
  expect(icons.map((i) => `${i.sizes} ${i.purpose ?? 'any'}`)).toEqual(['192x192 any', '512x512 any', '192x192 maskable', '512x512 maskable']);
});
