import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { lightAt } from './light';
import { type Season, type Weather, weatherOf } from './outside';
import type { Bed } from './plan';
import { Still, stillDog, stillOutline, stillSign } from './Still';
import { bozena, modelsOf } from './vehicle';

const size = { width: 1280, height: 656 };
const free = { left: 392, top: 0, right: 1280, bottom: 656 };
const models = modelsOf([{ id: 1, number: 1, isHome: true }, { id: 2, number: 2, isHome: true }, { id: 3, number: 3, isHome: true, kind: 'van' }]);
const draw = (hour: number, places: [number, number][], bed: Bed = 'blanket') =>
  renderToStaticMarkup(<Still free={free} size={size} light={lightAt(hour)} places={new Map(places)} models={models} bed={bed} />);

it('draws the vehicles at home, in light for the time of day', () => {
  expect(draw(13, [[1, 0], [2, 1]]).length).toBeGreaterThan(draw(13, [[1, 0]]).length);
  expect(draw(13, [])).not.toBe(draw(23, []));
  expect(draw(5.6, [[1, 0], [2, 1], [3, 4]])).not.toMatch(/NaN|undefined/);
});

it('draws the old truck, a new truck and a van differently', () => {
  const parts = [draw(13, [[1, 0]]), draw(13, [[2, 0]]), draw(13, [[3, 4]])].map((picture) => picture.length);
  expect(new Set(parts).size).toBe(3);
  const [, r, g, b] = /rgb\((\d+) (\d+) (\d+)\)/.exec(draw(13, [[1, 0]]).split('M-1.23 -0.75')[1]!)!.map(Number);
  expect(g).toBeGreaterThan(Math.max(r!, b!));
  expect(bozena.cab).toBe('small');
});

it('puts the dog on his blanket or into his kennel', () => {
  expect(draw(23, [], 'kennel')).not.toBe(draw(23, [], 'blanket'));
});

it('shows the season, the weather and Christmas', () => {
  const look = (season?: Season, weather: Partial<Weather> = {}, isChristmas = false) => renderToStaticMarkup(
    <Still free={free} size={size} light={lightAt(13)} places={new Map([[1, 0], [3, 4]])} models={models} bed="blanket" season={season} weather={weatherOf(weather)} isChristmas={isChristmas} />,
  );
  const plain = look();
  const pictures = [
    plain, look('spring'), look('summer'), look('autumn'), look('winter'), look('winter', { snow: 1 }), look('winter', { snowfall: 1 }),
    look('autumn', { rain: 1 }), look('autumn', { fog: 1 }), look('winter', {}, true),
  ];
  expect(new Set(pictures).size).toBe(pictures.length);
  for (const picture of pictures) expect(picture).not.toMatch(/NaN|undefined/);
});

it('keeps all places, the dog and the signs beside each other in the free part', () => {
  const edges = (outline: [number, number][]) => [Math.min(...outline.map((s) => s[0])), Math.max(...outline.map((s) => s[0]))] as const;
  const [trucks, vans] = [[0, 1, 2, 3], [4, 5]].map((places) => places.map((place) => edges(stillOutline(free, place).outline)));
  const row = [...trucks!, edges(stillDog(free, 'blanket').outline), ...vans!];
  expect(row[0]![0]).toBeGreaterThan(free.left);
  expect(row.at(-1)![1]).toBeLessThan(free.right);
  for (let i = 1; i < row.length; i++) expect(row[i]![0]).toBeGreaterThan(row[i - 1]![1]);
  expect(stillSign(free, 'truck')[1]).toBeLessThan(free.bottom);
  expect(stillSign(free, 'van')[0]).toBeGreaterThan(stillSign(free, 'truck')[0] + 200);
});
