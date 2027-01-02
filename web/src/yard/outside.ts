import type { WeatherKind } from '../api';
import { type Light, lightAt, type Rgb } from './light';
import { inNorth, isNorth, northernLight } from './north';

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

/** The time of the year and the weather in the yard. Everything can be left out. All amounts go from 0 to 1. */
export interface Outside {
  season?: Season;
  /** How much snow lies on the ground and on the roofs. */
  snow?: number;
  /** How much snow falls now. */
  snowfall?: number;
  /** How much rain falls now. The ground is wet then. */
  rain?: number;
  fog?: number;
  /** What people call it. It decides about the clouds on the way. */
  kind?: WeatherKind;
  /** How far north it is, in degrees. It only matters where the sun does not rise or set on some days. */
  lat?: number;
  /** What people expect of the next day. Thin clouds come before the rain. */
  next?: WeatherKind;
  /** The two numbers of the day for the wind, from the server. */
  airLuck?: readonly [number, number];
}

export interface Weather { snow: number; snowfall: number; rain: number; fog: number }

const amount = (n = 0) => Math.max(0, Math.min(Number.isFinite(n) ? n : 0, 1));
export const weatherOf = ({ snow, snowfall, rain, fog }: Outside = {}): Weather => (
  { snow: amount(snow), snowfall: amount(snowfall), rain: amount(rain), fog: amount(fog) }
);

/** True when the weather has changed so much that a new picture is worth drawing. */
export const isNewWeather = (drawn: Weather, now: Weather) =>
  (Object.keys(now) as (keyof Weather)[]).some((key) => Math.abs(drawn[key] - now[key]) > 0.02 || (drawn[key] === 0) !== (now[key] === 0));

/** What grows in a season. */
export interface Nature {
  grass: string;
  /** Colours of the trees that lose their leaves in autumn. */
  leaves: readonly string[];
  /** Colours of blossoms. Some trees wear them instead of leaves. */
  blossoms: readonly string[];
  firs: readonly string[];
  /** Trees without leaves. */
  isBare: boolean;
  /** Leaves on the ground, as a share of the most. */
  fallen: number;
}

const firs = ['#5f9a4c', '#74a84f', '#4c8a52', '#8bb158'];
const summer: Nature = { grass: '#7a9858', leaves: ['#5f9a4c', '#74a84f', '#4c8a52', '#8bb158'], blossoms: [], firs, isBare: false, fallen: 0 };
const natures: Record<Season, Nature> = {
  spring: { ...summer, grass: '#7ea351', leaves: ['#8cc152', '#a3cc5c', '#79b553', '#b3d168'], blossoms: ['#f3c6d3', '#faf0ee'] },
  summer,
  autumn: { ...summer, grass: '#8d8a4c', leaves: ['#d9822b', '#c4512d', '#e0ac35', '#b8692c'], firs: ['#5b8a4b', '#668f4c', '#4a7c4d', '#6f924f'], fallen: 1 },
  winter: { ...summer, grass: '#8b9172', leaves: ['#7c6a52'], firs: ['#4d7a4a', '#577f4c', '#3f6d49', '#648650'], isBare: true },
};
/** Without a season, the yard looks as in summer. */
export const natureOf = (season?: Season): Nature => natures[season ?? 'summer'];

/** When the sun rises and sets. `lightAt` knows only one day of the year, the one of spring. */
const suns: Record<Season, { rise: number; set: number }> = {
  spring: { rise: 5.5, set: 20.5 }, summer: { rise: 4.75, set: 22 }, autumn: { rise: 6.75, set: 19 }, winter: { rise: 8, set: 17 },
};
const usual = suns.spring;

/** The hour of a spring day that has the same light as an hour in another season. */
export function likeInSpring(hour: number, season: Season = 'spring'): number {
  const { rise, set } = suns[season];
  // The morning and the evening take as long as always. Noon and midnight stay where they are.
  const steps = [[0, 0], [rise - 0.75, usual.rise - 0.75], [rise + 1.5, usual.rise + 1.5], [13, 13], [set - 1.5, usual.set - 1.5], [set + 1, usual.set + 1], [24, 24]] as const;
  const i = Math.max(1, steps.findIndex(([at]) => hour < at));
  const [[a, from], [b, to]] = [steps[i - 1]!, steps[i]!];
  return from + ((hour - a) / (b - a)) * (to - from);
}

/** Something that depends on the hour of a spring day, at an hour of this season and at this place. */
export const overDay = (hour: number, { season = 'spring', lat }: Outside = {}, value: (like: number) => number): number =>
  (isNorth(lat) ? inNorth(hour, season, lat, value) : value(likeInSpring(hour, season)));

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const blend = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
/** The same brightness, but as grey as clouds. */
const cloudy = ([r, g, b]: Rgb): Rgb => {
  const grey = r * 0.3 + g * 0.55 + b * 0.15;
  return [grey * 0.96, grey, grey * 1.05];
};

/** The light in the yard for an hour of the game day, a season and the weather. */
export function lightFor(hour: number, outside: Outside = {}): Light {
  const light = isNorth(outside.lat) ? northernLight(hour, outside.season ?? 'spring', outside.lat) : lightAt(likeInSpring(hour, outside.season));
  const { snowfall, rain, fog } = weatherOf(outside);
  const clouds = Math.max(rain, snowfall * 0.85, fog * 0.8);
  if (!clouds) return light;
  return {
    ...light,
    sun: blend(light.sun, cloudy(light.sun), clouds * 0.8), sunPower: light.sunPower * (1 - 0.78 * clouds),
    sky: blend(light.sky, cloudy(light.horizon), clouds * 0.85), horizon: blend(light.horizon, cloudy(light.horizon), clouds * 0.85),
    above: blend(light.above, cloudy(light.above), clouds * 0.7), softPower: light.softPower * (1 + 0.15 * clouds),
  };
}

/** The season and the weather in words, or nothing when nothing is known. */
export function outsideText(outside: Outside = {}, isChristmas = false): string {
  const { snow, snowfall, rain, fog } = weatherOf(outside);
  const parts = [
    outside.season && `It is ${outside.season}.`, snow > 0.05 && 'Snow lies in the yard.', snowfall > 0.05 && 'It is snowing.',
    rain > 0.05 && 'It is raining.', fog > 0.2 && 'It is foggy.', isChristmas && 'The yard has Christmas lights.',
  ];
  return parts.filter(Boolean).join(' ');
}
