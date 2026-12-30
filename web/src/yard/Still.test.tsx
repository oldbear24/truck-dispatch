import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { lightAt } from './light';
import { type Season, type Weather, weatherOf } from './outside';
import type { Bed } from './plan';
import { buildingKinds, type PlotView } from './plots';
import { Still, stillDog, stillField, stillOutline, stillSign } from './Still';
import { apart, modelsOf, withTrailers } from './vehicle';

const size = { width: 1280, height: 656 };
const free = { left: 392, top: 0, right: 1280, bottom: 656 };
const models = modelsOf(withTrailers(
  [{ id: 1, number: 1, isHome: true }, { id: 2, number: 2, isHome: true }, { id: 3, number: 3, isHome: true, kind: 'van' }],
  [{ id: 1, number: 1, vehicle: { model: 'tipper' } }],
));
const draw = (hour: number, places: [number, number][], bed: Bed = 'blanket') =>
  renderToStaticMarkup(<Still free={free} size={size} light={lightAt(hour)} places={new Map(places)} models={models} bed={bed} />);

it('draws the vehicles at home, in light for the time of day', () => {
  expect(draw(13, [[1, 0], [2, 1]]).length).toBeGreaterThan(draw(13, [[1, 0]]).length);
  expect(draw(13, [[apart(1), 6]]).length).toBeGreaterThan(draw(13, []).length);
  expect(draw(13, [])).not.toBe(draw(23, []));
  expect(draw(5.6, [[1, 0], [2, 1], [3, 4]])).not.toMatch(/NaN|undefined/);
});

it('puts a banner with the number in front of a vehicle that has got a badge', () => {
  const feast = (km?: number) => renderToStaticMarkup(<Still free={free} size={size} light={lightAt(13)} places={new Map([[1, 0]])} models={modelsOf([{ id: 1, number: 1, isHome: true, ...(km && { feast: km }) }])} bed="blanket" />);
  expect(feast()).not.toContain(' km');
  expect(feast(100_000)).toContain('100,000 km');
  expect(feast(1_000_000).length).toBeGreaterThan(feast(10_000).length);
  expect(feast(1_000_000)).not.toMatch(/NaN|undefined/);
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
  const trailers = [6, 7, 8, 9].map((place) => stillOutline(free, place).outline);
  trailers.forEach((trailer, i) => {
    expect(edges(trailer)[0]).toBeGreaterThan(i ? edges(trailers[i - 1]!)[1] : trucks!.at(-1)![1]);
    expect(edges(trailer)[1]).toBeLessThan(free.right);
    expect(Math.max(...trailer.map((s) => s[1]))).toBeLessThan(Math.min(...stillOutline(free, 4).outline.map((s) => s[1])) + 1); // above the vans
  });
  expect(stillSign(free, 'trailer')[1]).toBeGreaterThan(free.top);
  expect(stillSign(free, 'truck')[1]).toBeLessThan(free.bottom);
  expect(stillSign(free, 'van')[0]).toBeGreaterThan(stillSign(free, 'truck')[0] + 200);
});

it('shows every building, every step of a building site, and a sign on free land', () => {
  const look = (...plots: PlotView[]) => renderToStaticMarkup(<Still free={free} size={size} light={lightAt(22)} places={new Map()} models={models} bed="kennel" plots={plots} />);
  const free1: PlotView = { kind: null, level: 0, site: null };
  const pictures = [
    look(), look(free1), look(free1, free1),
    ...buildingKinds.flatMap((kind) => ([1, 2, 3] as const).flatMap((n) => [look({ kind, level: n, site: null }), look({ kind, level: 0, site: { level: 3, step: n } })])),
    look({ kind: 'office', level: 1, site: { level: 2, step: 2 } }),
  ];
  expect(new Set(pictures).size).toBe(pictures.length);
  for (const picture of pictures) expect(picture).not.toMatch(/NaN|undefined/);
  const [first, second] = [0, 1].map((i) => stillField(free, i, free1).outline.map((s) => s[0]));
  expect(Math.min(...first!)).toBeGreaterThan(Math.max(...second!)); // counted from the right
});
