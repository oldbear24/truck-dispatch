// @ts-expect-error Only tests run in Node, so its types are not installed.
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { expect, test } from 'vitest';
import type { GreatRoad } from '../api';
import { balloonAt, type Driving, drivingAs, grounds, hasTrain, type Standing, standingAt, stickers } from '../ride/finds';
import { nations } from '../ride/traffic';
import { airOf } from '../ride/weather';
import type { Season } from '../yard/outside';
import { Board } from './Board';
import { isOnlyForVans } from './greatRoads';
import { about } from './stickers';

const server = (file: string): string => readFileSync(`../server/internal/${file}`, 'utf8');

test('the album has the same stickers as the server', () => {
  const list = /var Stickers = \[\]string\{([\s\S]*?)\n\}/.exec(server('game/album.go'))![1]!;
  expect([...list.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).toSorted()).toEqual([...stickers].toSorted());
  expect(Object.keys(about).toSorted()).toEqual([...stickers].toSorted());
});

test('only the roads that are too narrow for a truck are for vans', () => {
  const ids = [...server('places/great_roads.go').matchAll(/^\t\{"([a-z-]+)", "/gm)].map((m) => m[1]!);
  expect(ids).toHaveLength(18);
  expect(ids.filter(isOnlyForVans)).toEqual(['hochtor', 'ruegen', 'blanka', 'redzinski']);
});

/** On how many of these days one meets each thing, when one passes 60 free spots and 60 cars a day. That is about a quarter of an hour. */
function daysWith(season: Season, days: number): Map<string, number> {
  const count = new Map<string, number>();
  for (let day = 0; day < days; day++) {
    const seen = new Set<string>();
    for (const hour of [7, 13, 19]) {
      const air = airOf({ season }, hour);
      const now = { day, season, hour, air };
      for (let i = 0; i < 20; i++) {
        const luck = ((i * 7919 + day * 104_729 + hour * 31) % 1_000_003) / 1_000_003;
        const thing: Standing | null = standingAt({ ground: grounds[i % 4]!, room: [7, 14, 7, 7, 23, 14][(i + day) % 6]!, luck, away: 15 + ((i * 13 + day * 11) % 40), isHigh: i % 5 === 0 }, now);
        if (thing) seen.add(thing);
      }
      for (let id = 0; id < 20; id++) {
        const car: Driving | null = drivingAs(id + day * 997 + hour * 41, id % 2 ? 'road' : 'motorway', now);
        if (car) seen.add(car);
      }
      if (balloonAt(day * 3, now)) seen.add('balloon');
      if (hasTrain((day % 97) / 97, day)) seen.add('train');
    }
    for (const thing of seen) count.set(thing, (count.get(thing) ?? 0) + 1);
  }
  return count;
}

test('everything in the album is really there, and rare things are rare', () => {
  const all = (['spring', 'summer', 'autumn', 'winter'] as const).map((season) => daysWith(season, 300));
  const best = (thing: string) => Math.max(...all.map((days) => days.get(thing) ?? 0));
  const large = ['castle', 'church', 'windmill'];
  const rare = ['wedding-car', 'circus-truck', 'northern-hare'];
  // Plates are on usual cars, and the other truck is the one that one rides along with.
  for (const thing of stickers) {
    if (thing.startsWith('plate-')) expect(nations).toContain(thing.slice(-2).toUpperCase());
    else if (thing !== 'other-truck') expect(best(thing), thing).toBeGreaterThan(large.includes(thing) || rare.includes(thing) ? 5 : 30);
  }
  for (const thing of rare) expect(best(thing), thing).toBeLessThan(90);
  expect(nations.every((n) => (stickers as readonly string[]).includes(`plate-${n.toLowerCase()}`))).toBe(true);
  const [, , , winter] = all;
  expect([winter!.get('stork'), winter!.get('cow'), winter!.get('balloon')]).toEqual([undefined, undefined, undefined]);
});

test('two players see the same thing at the same place', () => {
  const now = { day: 12, season: 'summer' as const, hour: 9, air: airOf({ season: 'summer' }, 9) };
  const spot = { ground: 'meadow' as const, room: 14, luck: 0.31234, away: 30, isHigh: false };
  expect(standingAt(spot, now)).toBe(standingAt({ ...spot }, { ...now }));
});

test('the board shows what is missing, and what only a van can reach', () => {
  const roads: GreatRoad[] = [
    { id: 'hochtor', name: 'High Alpine Road', kind: 'pass', country: 'AT', lon: 12.8, lat: 47, fact: '2,504 m high' },
    { id: 'tauern', name: 'Tauern Tunnel', kind: 'tunnel', country: 'AT', lon: 13.4, lat: 47.2, fact: '6.5 km long' },
  ];
  const won = { data: [{ id: 'tauern', at: Date.now() - 60_000, truck: { id: 1, name: 'Božena' }, driver: 'You' }], error: null, reload: () => {} };
  const html = renderToStaticMarkup(createElement(Board, { roads, won, fleet: [] }));
  expect(html).toContain('Božena with you');
  expect(html).toContain('Only a van gets there');
  expect(html.indexOf('Tauern Tunnel')).toBeLessThan(html.indexOf('High Alpine Road'));
});
