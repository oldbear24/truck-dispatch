import type { City } from '../api';
import { type Path, step, toScreen } from './path';
import type { Country } from './tiles';

// What stands on the signs beside the road.

/** A city of the game that the road comes by, with the sample that is closest to it. */
export interface Stage { name: string; at: number }

export interface Sign {
  at: number;
  /** Distances to the next cities, or the name of a country at its border. */
  kind: 'distances' | 'border';
  country: Country;
  isMotorway: boolean;
  ref?: string;
  rows: { name: string; km: number }[];
}

/** A road comes by a city when it is not further away than this, in real metres. */
const byTheRoad = 13_000;
/** Real metres between two signs with distances. */
export const signEvery = 5000;

/** All cities on the way, without the one where it starts. */
export function stagesOf(path: Path, cities: readonly Pick<City, 'name' | 'lon' | 'lat'>[]): Stage[] {
  const perSample = (path.real[path.count - 1]! - path.real[0]!) / path.count;
  const stages = cities.flatMap(({ name, lon, lat }) => {
    const [x, z] = toScreen(path.frame, [lon, lat]);
    let [best, at] = [Infinity, 0];
    for (let i = 0; i < path.count; i += 5) {
      const d = Math.hypot(path.x[i]! - x, path.z[i]! - z);
      if (d < best) [best, at] = [d, i];
    }
    const isStart = path.real[at]! < byTheRoad && path.real[path.count - 1]! > 2 * byTheRoad;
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
  CZ: [{ ground: '#0b7a3e', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }, { ground: '#1556a8', text: '#ffffff', ref: '#1556a8', refText: '#ffffff' }],
  DE: [{ ground: '#0f4fa0', text: '#ffffff', ref: '#0f4fa0', refText: '#ffffff' }, { ground: '#f5c400', text: '#15181b', ref: '#f5c400', refText: '#15181b' }],
  PL: [{ ground: '#0f4fa0', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }, { ground: '#0b7a3e', text: '#ffffff', ref: '#c62828', refText: '#ffffff' }],
};
export const coloursOf = ({ country, isMotorway }: Pick<Sign, 'country' | 'isMotorway'>): Colours => colours[country][isMotorway ? 0 : 1];

export const countryNames: Record<Country, string> = { CZ: 'Česko', DE: 'Deutschland', PL: 'Polska' };
