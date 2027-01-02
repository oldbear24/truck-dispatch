import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { Border } from '../api';
import { createPath } from '../ride/path';
import { crossingOf } from '../ride/signs';
import { BorderCards, Welcome } from './BorderCard';
import { borderOf, Borders, postsOf, useClosedText } from './borders';

const border: Border = {
  region: 'eastern-poland', name: 'middle and eastern Poland', state: 'building', cities: ['warsaw', 'lodz'], towns: ['wroclaw'], line: [[18, 50], [18, 52], [18, 54]], startsAt: 1, opensAt: Date.now() + 60_000, openedAt: null,
  goalTonnes: 300, tonnes: 75, ownTonnes: 25, helpers: [{ company: 'Anna Trans', tonnes: 50 }], sign: null,
};
const drawn = (borders: Border[], what: () => unknown) => renderToStaticMarkup(createElement(Borders, { value: borders }, createElement(what as () => null)));

test('the bar is there only as long as the cities need help', () => {
  const html = drawn([border], BorderCards);
  expect(html).toContain('<b>75\u00a0t</b> of 300\u00a0t delivered. You brought 25\u00a0t.');
  expect(html).toContain('Anna Trans');
  expect(html).toContain('It opens by itself');
  expect(html).toContain('The border to middle');
  expect(drawn([{ ...border, name: 'Finland', isSea: true }], BorderCards)).toContain('The ferry to Finland');
  for (const state of ['waiting', 'soon', 'open'] as const) expect(drawn([{ ...border, state }], BorderCards)).toBe('');
});

test('a grey city tells why nobody can drive there', () => {
  const Text = ({ id }: { id: string }) => useClosedText()([{ id, name: 'Łódź' }]);
  const text = (borders: Border[], id: string) => drawn(borders, () => createElement(Text, { id }));
  expect(text([border], 'lodz')).toBe('Łódź is not open yet, because the border is still closed.');
  expect(text([border], 'gdansk')).toContain('waits for its part of the map');
  expect(borderOf([{ ...border, state: 'open' }], 'lodz')).toBeUndefined();
  expect(text([{ ...border, isSea: true }], 'lodz')).toBe('Łódź is not open yet, because the ferry does not sail yet.');
});

test('the sign has the words of the server and all names', () => {
  const html = renderToStaticMarkup(createElement(Welcome, { sign: { title: 'Welcome', text: 'This border was opened by:', companies: ['Anna Trans', 'David & Sons'] } }));
  expect(html).toContain('This border was opened by:');
  expect(html).toContain('David &amp; Sons');
});

test('the barriers stand on the line', () => {
  const posts = postsOf(border.line)!;
  expect(posts.main[1]).toBeCloseTo(51.08);
  expect(posts.others.map(([lon]) => lon)).toEqual([18, 18, 18]);
  expect(postsOf([[1, 1]])).toBeNull();
});

test('the sign stands at the road into the new land, and not at the road out of it', () => {
  const middle = [20.5, 52] as const;
  const [west, east] = [[17.6, 51.9, 0], [18.4, 52.1, 3000]] as [number, number, number][];
  const inwards = createPath([west!, east!], 60);
  const at = crossingOf(inwards, { line: border.line, middle })!;
  expect(at / inwards.last).toBeGreaterThan(0.4);
  expect(at / inwards.last).toBeLessThan(0.6);
  expect(crossingOf(createPath([[18.4, 52.1, 0], [17.6, 51.9, 3000]], 60), { line: border.line, middle })).toBeNull();
  expect(crossingOf(createPath([[16, 51.9, 0], [17, 52.1, 3000]], 60), { line: border.line, middle })).toBeNull();
});
