import type { City } from '../api';
import { type Path, step, toScreen } from './path';
import type { Country } from './tiles';
import type { Landmark } from './town';

// What stands on the signs beside the road.

/** A city of the game that the road comes by, with the sample that is closest to it. */
export interface Stage { name: string; at: number }

export interface Sign {
  at: number;
  /** Distances to the next cities, the name of a country at its border, or the thanks at a border that all companies have opened together. */
  kind: 'distances' | 'border' | 'welcome';
  country: Country;
  isMotorway: boolean;
  ref?: string;
  rows: { name: string; km: number }[];
  /** Only for a welcome, with the words of the server. */
  words?: { title: string; text: string; companies: readonly string[] };
}

/** A border that the companies of this world have opened, with the line where it is on the map. */
export interface OpenedBorder { line: readonly (readonly [lon: number, lat: number])[]; /** The middle of the cities behind it. */ middle: readonly [lon: number, lat: number]; words: NonNullable<Sign['words']> }

/** The first sample where the road comes over a border into the land behind it, or null. Whoever leaves that land needs no welcome. */
export function crossingOf(path: Path, { line, middle }: Pick<OpenedBorder, 'line' | 'middle'>): number | null {
  const [mx, mz] = toScreen(path.frame, middle);
  const away = (i: number) => { const at = Math.max(path.first, Math.min(path.last, i)); return Math.hypot(path.x[at]! - mx, path.z[at]! - mz); };
  const points = line.map((p) => toScreen(path.frame, p));
  const isLeft = (ax: number, az: number, bx: number, bz: number, x: number, z: number) => (bx - ax) * (z - az) - (bz - az) * (x - ax) > 0;
  // Large steps first, and then the exact place in one of them
  const meets = (from: number, to: number) => {
    const [ax, az, bx, bz] = [path.x[from]!, path.z[from]!, path.x[to]!, path.z[to]!];
    return points.some(([x, z], i) => {
      if (!i) return false;
      const [px, pz] = points[i - 1]!;
      return isLeft(ax, az, bx, bz, px, pz) !== isLeft(ax, az, bx, bz, x, z) && isLeft(px, pz, x, z, ax, az) !== isLeft(px, pz, x, z, bx, bz);
    });
  };
  const stride = 24;
  for (let from = path.first; from < path.last; from += stride) {
    const to = Math.min(path.last, from + stride);
    if (!meets(from, to) || away(to + 60) > away(from - 60)) continue;
    for (let i = from; i < to; i++) if (meets(i, i + 1)) return i;
    return from;
  }
  return null;
}

/** A road comes by a city when it is not further away than this, in real metres. */
const byTheRoad = 13_000;
/** Real metres between two signs with distances. */
export const signEvery = 5000;

/** All cities on the way, without the one where it starts. */
export function stagesOf(path: Path, cities: readonly Pick<City, 'name' | 'lon' | 'lat'>[]): Stage[] {
  const perSample = (path.real[path.last]! - path.real[path.first]!) / (path.last - path.first + 1);
  const stages = cities.flatMap(({ name, lon, lat }) => {
    const [x, z] = toScreen(path.frame, [lon, lat]);
    let [best, at] = [Infinity, 0];
    for (let i = path.first; i <= path.last; i += 5) {
      const d = Math.hypot(path.x[i]! - x, path.z[i]! - z);
      if (d < best) [best, at] = [d, i];
    }
    const isStart = path.real[at]! < byTheRoad && path.real[path.last]! > 2 * byTheRoad;
    return (best / step) * perSample < byTheRoad && !isStart ? [{ name, at }] : [];
  });
  return stages.sort((a, b) => a.at - b.at);
}

/** The next cities and the last one, with real distances. A city that is only a few minutes away is left out. */
export function rowsAt(path: Path, stages: readonly Stage[], at: number, most = 3): Sign['rows'] {
  const ahead = stages.flatMap(({ name, at: there }) => {
    const km = Math.round((path.real[there]! - path.real[at]!) / 1000);
    return km >= 2 ? [{ name, km }] : [];
  });
  return ahead.length > most ? [...ahead.slice(0, most - 1), ahead.at(-1)!] : ahead;
}

/** Whether a sign with distances stands at a sample: at the first one after each full step. */
export const hasSign = ({ real }: Path, i: number) => i > 0 && Math.floor(real[i]! / signEvery) > Math.floor(real[i - 1]! / signEvery);

export interface Colours { ground: string; text: string; ref: string; refText: string }

/** Each country has its own colours, for motorways and for all other roads. */
const colours: Record<Country, [motorway: Colours, other: Colours]> = {
  AT: [{ ground: '#0f4fa0', text: '#ffffff', ref: '#0f4fa0', refText: '#ffffff' }, { ground: '#ffffff', text: '#15181b', ref: '#1556a8', refText: '#ffffff' }],
  CZ: [{ ground: '#0b7a3e', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }, { ground: '#1556a8', text: '#ffffff', ref: '#1556a8', refText: '#ffffff' }],
  DE: [{ ground: '#0f4fa0', text: '#ffffff', ref: '#0f4fa0', refText: '#ffffff' }, { ground: '#f5c400', text: '#15181b', ref: '#f5c400', refText: '#15181b' }],
  FI: [{ ground: '#0b7a3e', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }, { ground: '#1556a8', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }],
  PL: [{ ground: '#0f4fa0', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }, { ground: '#0b7a3e', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }],
  SK: [{ ground: '#0b7a3e', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }, { ground: '#1556a8', text: '#ffffff', ref: '#1556a8', refText: '#ffffff' }],
};
export const coloursOf = ({ country, isMotorway }: Pick<Sign, 'country' | 'isMotorway'>): Colours => colours[country][isMotorway ? 0 : 1];

export const countryNames: Record<Country, string> = { AT: 'Österreich', CZ: 'Česko', DE: 'Deutschland', FI: 'Suomi', PL: 'Polska', SK: 'Slovensko' };

/** What the ride has to know about a city of the game. Its places tell where a harbour is. */
export type GameCity = Pick<City, 'name' | 'lon' | 'lat'> & { id?: string; country?: string; places?: readonly Pick<City['places'][number], 'kind' | 'lon' | 'lat'>[] };

/** Around these cities, people have dug for coal for a long time. */
const mining: ReadonlySet<string> = new Set(['ostrava', 'katowice']);

/** All sea ports are north of here, and all river ports are south of it. */
const coast = 52.9;

/** The country of the nearest city, for a road of which the map does not tell it. */
export function countryNear({ frame }: Pick<Path, 'frame'>, cities: readonly GameCity[], x: number, z: number): string | undefined {
  let [found, least]: [string | undefined, number] = [undefined, Infinity];
  for (const { lon, lat, country } of cities) {
    const [cx, cz] = toScreen(frame, [lon, lat]);
    const far = Math.hypot(cx - x, cz - z);
    if (country && far < least) [found, least] = [country, far];
  }
  return found;
}

export function landmarksOf({ frame }: Path, cities: readonly GameCity[]): Landmark[] {
  return cities.flatMap(({ id, lon, lat, places = [] }) => {
    const ports = places.filter((p) => p.kind === 'port').map((p): Landmark => { const [x, z] = toScreen(frame, [p.lon, p.lat]); return { kind: p.lat > coast ? 'port' : 'riverPort', x, z, reach: p.lat > coast ? 700 : 260 }; });
    const [x, z] = toScreen(frame, [lon, lat]);
    return id && mining.has(id) ? [...ports, { kind: 'mine', x, z, reach: 7000 }] : ports;
  });
}
