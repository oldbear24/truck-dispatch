import type { WeatherKind } from '../api';
import { chance } from '../ride/path';
import { likeInSpring, type Season } from '../yard/outside';

// Which clouds there are, how high they are, and where the wind comes from at three heights. Everything follows from the weather of the day,
// which the game decides, and from the hour. So the ride, the map and a flight always have the same sky.

/** White heaps of a sunny day, a low grey cover with gaps, a flat grey one that rains, a storm, and thin ones very high up. */
export type CloudKind = 'cumulus' | 'stratocumulus' | 'stratus' | 'cumulonimbus' | 'cirrus';
export interface Layer {
  kind: CloudKind;
  /** The share of the sky, from 0 to 1. */
  cover: number;
  /** Where it begins and ends, in metres above the land. */
  base: number;
  top: number;
}
/** `from` is where it comes from, in degrees from north. */
export interface Wind { from: number; kmh: number }
export type Level = 'ground' | 'middle' | 'high';
/** Metres above the land, for each of the three winds. */
export const levels: Record<Level, number> = { ground: 0, middle: 3000, high: 9000 };
/** `sea` is the one over open water, where nothing holds it back. */
export interface Sky { layers: readonly Layer[]; winds: Record<Level | 'sea', Wind> }

/** The luck of a day: that of the server, so that a plane and the sky have the same wind. Without it, everybody works out the same one. */
export const luckOf = (day: number, known?: readonly [number, number]): readonly [number, number] => known ?? [chance(day, 1, 91), chance(day, 2, 91)];

const smooth = (from: number, to: number, v: number) => { const t = Math.max(0, Math.min(1, (v - from) / (to - from))); return t * t * (3 - 2 * t); };
const isWet = (kind?: WeatherKind) => kind === 'rain' || kind === 'snow' || kind === 'storm';
/** How strongly the sun makes clouds in a season. */
const suns: Record<Season, number> = { spring: 0.9, summer: 1, autumn: 0.55, winter: 0.2 };
/** In the middle of the day, for each weather. */
const heaps: Record<WeatherKind, number> = { clear: 0.42, heat: 0.24, frost: 0.16, clouds: 0.12, fog: 0.12, rain: 0, snow: 0, storm: 0 };
/** km/h in the middle height, as the game has it for planes. */
const strengths: Record<WeatherKind, number> = { clear: 30, clouds: 45, rain: 60, storm: 100, heat: 15, fog: 5, frost: 25, snow: 45 };

export interface SkyDay {
  kind?: WeatherKind;
  season?: Season;
  /** What people expect of tomorrow. Thin clouds come before the rain. */
  next?: WeatherKind;
  /** Two numbers from 0 to 1 that belong to the day: the direction of the wind, and its strength. */
  luck?: readonly [number, number];
}

export function skyOf({ kind = 'clear', season = 'summer', next, luck = [0.5, 0.5] }: SkyDay, hour: number): Sky {
  const like = likeInSpring(hour, season);
  const warm = suns[season];
  // The sun warms the ground, and heaps grow until the afternoon. In the evening they are gone.
  const grown = smooth(8.5, 13, like) * (1 - smooth(16.5, 20, like));
  const layers: Layer[] = [];
  const add = (of: CloudKind, cover: number, base: number, top: number) => { if (cover > 0.015) layers.push({ kind: of, cover: Math.min(1, cover), base: Math.round(base), top: Math.round(top) }); };

  const low = 700 + 900 * warm;
  const heap = heaps[kind] * (0.35 + 0.65 * warm) * grown;
  add('cumulus', heap, low, low + 300 + 1500 * warm * grown * (kind === 'heat' ? 1.6 : 1));
  if (kind === 'clouds') add('stratocumulus', 0.74 - 0.16 * grown * warm, 900, 1500);
  // After a cold night, a clear morning can begin grey.
  if (kind === 'clear' || kind === 'frost') add('stratocumulus', 0.3 * (1 - warm) * smooth(3, 6, like) * (1 - smooth(8, 11, like)), 600, 950);
  if (kind === 'fog') add('stratus', 0.85 - 0.5 * grown, 0, 350);
  if (kind === 'rain') add('stratus', 0.96, 500, 3800);
  if (kind === 'snow') add('stratus', 0.92, 400, 3200);
  if (kind === 'storm') { add('stratus', 0.7, 900, 2600); add('cumulonimbus', 1, 900, 11_000); }
  // On a hot afternoon, one grows far away and brings nothing.
  if (kind === 'heat') add('cumulonimbus', 0.3 * smooth(14, 17, like) * (1 - smooth(19, 21, like)), 1600, 9500);
  const thin = isWet(next) && !isWet(kind) ? 0.75 : { clear: 0.28, heat: 0.14, frost: 0.34, clouds: 0.3, fog: 0.1, rain: 0, snow: 0, storm: 0 }[kind];
  add('cirrus', thin, 8200, 9400);

  // It mostly comes from the west. It is strongest high up, where nothing holds it, and turns to the right on the way up.
  const middle = strengths[kind] * (0.7 + 0.6 * luck[1]);
  const from = 270 + 120 * (luck[0] - 0.5);
  const turned = (by: number) => (((from + by) % 360) + 360) % 360;
  // By day, warm air mixes the wind down to the ground. At night it is calm there.
  const calm = 0.28 + 0.22 * smooth(7, 13, like) * (1 - smooth(17, 21, like));
  const winds = { ground: { from: turned(-28), kmh: middle * (kind === 'storm' ? 0.6 : calm) }, middle: { from: turned(0), kmh: middle }, high: { from: turned(22), kmh: middle * 1.45 + 12 }, sea: { from: turned(-28), kmh: middle * 0.75 } };
  return { layers, winds };
}

export const coverOf = (sky: Sky, kind: CloudKind): number => sky.layers.find((l) => l.kind === kind)?.cover ?? 0;
/** The wind at any height, between the three that one knows. */
export function windAt({ winds }: { winds: Record<Level, Wind> }, high: number): Wind {
  const [a, b, from, to] = high < levels.middle ? [winds.ground, winds.middle, levels.ground, levels.middle] : [winds.middle, winds.high, levels.middle, levels.high];
  const t = Math.max(0, Math.min(1, (high - from) / (to - from)));
  const turn = ((b.from - a.from + 540) % 360) - 180;
  return { from: (a.from + turn * t + 360) % 360, kmh: a.kmh + (b.kmh - a.kmh) * t };
}
/** Where things in the wind go, for one metre in a second: x to the east, z to the south. */
export const blows = ({ from }: Wind): readonly [x: number, z: number] => { const to = ((from + 180) * Math.PI) / 180; return [Math.sin(to), -Math.cos(to)]; };
