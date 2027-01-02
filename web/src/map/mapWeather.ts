import { forecastDay } from '../almanac/almanac';
import type { Almanac, City, Region, WeatherKind } from '../api';
import { luckOf, type Sky, skyOf, type Wind, windAt } from '../sky/sky';
import type { LngLat } from './style';

// The weather on the map: which areas have which weather, and where the wind blows to at a height. Everything comes from the almanac, which
// everybody has, and from the same sky as in the ride and in the plan of a flight.

/** The heights that a flight can choose, and the ground. */
export const heights = [{ id: 'ground', high: 0, name: 'Ground' }, { id: 'low', high: 1000, name: '1,000 m' }, { id: 'usual', high: 3000, name: '3,000 m' }, { id: 'high', high: 7000, name: '7,000 m' }] as const;
export type HeightId = (typeof heights)[number]['id'];
/** Today and the two days of the forecast. */
export const days = [0, 1, 2] as const;
export type Day = (typeof days)[number];
export const dayName = (day: Day): string => (day === 0 ? 'Now' : forecastDay(day - 1));

/** What colours an area. A clear sky has none. */
export const tints: Partial<Record<WeatherKind, string>> = { clouds: '#93a3b3', rain: '#3d86d6', storm: '#8b5be0', heat: '#e2703a', fog: '#c9ced2', frost: '#79cfee', snow: '#f1f7fc' };

const kmOf = ([aLon, aLat]: LngLat, [bLon, bLat]: LngLat) => Math.hypot((bLon - aLon) * Math.cos((((aLat + bLat) / 2) * Math.PI) / 180), bLat - aLat) * 111.3;

/** So far from a city, nobody knows the weather. */
const reach = 95;
/** From one point of the net to the next, in kilometres. */
export const apart = 62;
export interface Spot { at: LngLat; region: string }
/** A net of points over all regions, each with the region of its nearest city. Every other row is shifted, so that it looks less like a net. */
export function spotsOf(cities: readonly Pick<City, 'id' | 'lon' | 'lat'>[], regions: readonly Pick<Region, 'id' | 'cities'>[]): Spot[] {
  const regionOf = new Map(regions.flatMap((r) => r.cities.map((c) => [c, r.id] as const)));
  const known = cities.filter((c) => regionOf.has(c.id));
  if (known.length === 0) return [];
  const [south, north] = [Math.min(...known.map((c) => c.lat)) - 1, Math.max(...known.map((c) => c.lat)) + 1];
  const [west, east] = [Math.min(...known.map((c) => c.lon)) - 1.6, Math.max(...known.map((c) => c.lon)) + 1.6];
  const list: Spot[] = [];
  const up = (apart * 0.87) / 111.3;
  for (let row = 0, lat = south; lat <= north; row++, lat += up) {
    const step = apart / (111.3 * Math.cos((lat * Math.PI) / 180));
    for (let lon = west + (row % 2 ? step / 2 : 0); lon <= east; lon += step) {
      let [best, far] = [known[0]!, Infinity];
      for (const c of known) { const km = kmOf([lon, lat], [c.lon, c.lat]); if (km < far) [best, far] = [c, km]; }
      if (far <= reach) list.push({ at: [lon, lat], region: regionOf.get(best.id)! });
    }
  }
  return list;
}

export interface Weather { kind: WeatherKind; temperature: number; sky: Sky }
/** The weather of each region on a day. For a later day it is the forecast, and never more than that. `first` is the number of today, for the wind of an older server. */
export function weatherOn(almanac: Almanac, day: Day, hour: number, first: number): Map<string, Weather> {
  const luck = luckOf(first + day, almanac.airLuck?.[day]);
  return new Map(almanac.regions.flatMap(({ id, today, forecast }) => {
    const on = day === 0 ? { ...today, season: almanac.season } : forecast[day - 1];
    return on ? [[id, { kind: on.kind, temperature: on.temperature, sky: skyOf({ kind: on.kind, season: on.season, luck }, day === 0 ? hour : 12) }] as const] : [];
  }));
}
export const windOn = ({ sky }: Weather, height: HeightId): Wind => windAt(sky, heights.find((h) => h.id === height)!.high);

/** The middle of all cities of a region, for its sign. */
export function middleOf(region: Pick<Region, 'cities'>, cities: readonly Pick<City, 'id' | 'lon' | 'lat'>[]): LngLat | null {
  const own = cities.filter((c) => region.cities.includes(c.id));
  return own.length ? [own.reduce((s, c) => s + c.lon, 0) / own.length, own.reduce((s, c) => s + c.lat, 0) / own.length] : null;
}

const sides = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;
/** "35 km/h from the west" */
export const windWords = ({ from, kmh }: Wind): string => (kmh < 3 ? 'no wind' : `${Math.round(kmh)} km/h from the ${sides[Math.round((((from % 360) + 360) % 360) / 45) % 8]}`);
