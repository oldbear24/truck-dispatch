import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { lightAt } from './light';
import { Still, stillOutline } from './Still';

const size = { width: 1280, height: 656 };
const free = { left: 392, top: 0, right: 1280, bottom: 656 };
const draw = (hour: number, places: [number, number][]) => renderToStaticMarkup(<Still free={free} size={size} light={lightAt(hour)} places={new Map(places)} />);

it('draws the trucks at home, in light for the time of day', () => {
  expect(draw(13, [[1, 0], [2, 1]]).length).toBeGreaterThan(draw(13, [[1, 0]]).length);
  expect(draw(13, [])).not.toBe(draw(23, []));
  expect(draw(5.6, [])).not.toMatch(/NaN|undefined/);
});

it('keeps all truck places beside each other in the free part', () => {
  const edges = [0, 1, 2, 3].map((place) => stillOutline(free, place).outline.map((s) => s[0])).map((xs) => [Math.min(...xs), Math.max(...xs)] as const);
  expect(edges[0]![0]).toBeGreaterThan(free.left);
  expect(edges[3]![1]).toBeLessThan(free.right);
  for (const i of [1, 2, 3]) expect(edges[i]![0]).toBeGreaterThan(edges[i - 1]![1]);
});
