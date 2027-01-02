// @ts-expect-error There are no types for Node in this project.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { WeatherKind } from '../api';
import type { Season } from '../yard/outside';
import { skyOf, windAt, type Wind } from './sky';

type Pair = readonly [from: number, kmh: number];
interface Row {
  kind: WeatherKind; season: Season; next: WeatherKind | ''; luck: [number, number]; hour: number; layers: [kind: string, cover: number, base: number, top: number][];
  ground: Pair; middle: Pair; high: Pair; sea: Pair; at1500: Pair; at6500: Pair;
}

// The server has the same formula in winds.go, and tests it with the same table. So a plane flies in the winds that one sees on the page.
const rows = JSON.parse(readFileSync('../server/internal/sim/testdata/winds.json', 'utf8')) as Row[];

it('has a row for each weather, seven times', () => { expect(rows.length).toBeGreaterThanOrEqual(8 * 7); });

it.each(rows.map((r) => [`${r.kind} in ${r.season} at ${r.hour}, luck ${r.luck.join(' and ')}`, r] as const))('has the winds and clouds of the server: %s', (_, r) => {
  const sky = skyOf({ kind: r.kind, season: r.season, next: r.next || undefined, luck: r.luck }, r.hour);
  const same = (got: Wind, [from, kmh]: Pair) => { expect(Math.abs(got.from - from)).toBeLessThan(0.0001); expect(Math.abs(got.kmh - kmh)).toBeLessThan(0.0001); };
  same(sky.winds.ground, r.ground); same(sky.winds.middle, r.middle); same(sky.winds.high, r.high); same(sky.winds.sea, r.sea);
  same(windAt(sky, 1500), r.at1500); same(windAt(sky, 6500), r.at6500);
  expect(sky.layers.map((l) => [l.kind, l.base, l.top])).toEqual(r.layers.map(([kind, , base, top]) => [kind, base, top]));
  sky.layers.forEach((l, i) => { expect(Math.abs(l.cover - (r.layers[i]?.[1] ?? NaN))).toBeLessThan(0.0001); });
});
