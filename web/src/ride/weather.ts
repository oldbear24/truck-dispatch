import type { WeatherKind } from '../api';
import { type Light, type Rgb, sunrise, sunset } from '../yard/light';
import { isNorth, isNorthernSunUp, northernMoon } from '../yard/north';
import { lightFor, likeInSpring, type Outside, overDay, weatherOf } from '../yard/outside';
import { chance } from './path';

// The sky and the weather on the way, as plain numbers from 0 to 1. The game decides about the weather, and here it only gets a look.

export interface Air {
  /** How much of the sky is full of clouds. */
  cover: number;
  rain: number;
  snowfall: number;
  /** Lies on the ground. */
  snow: number;
  fog: number;
  /** Fog that lies low in the valleys, mostly in the morning. */
  mist: number;
  isStormy: boolean;
}

/** How cloudy each kind of weather is. */
const covers: Record<WeatherKind, number> = { clear: 0.2, heat: 0.08, frost: 0.14, clouds: 0.62, fog: 0.4, rain: 0.86, snow: 0.8, storm: 1 };

const smooth = (from: number, to: number, v: number) => { const t = Math.max(0, Math.min(1, (v - from) / (to - from))); return t * t * (3 - 2 * t); };

export function airOf(outside: Outside | undefined, hour: number): Air {
  const { snow, snowfall, rain, fog } = weatherOf(outside);
  const kind = outside?.kind;
  const cover = Math.max(kind ? covers[kind] : 0.3, rain > 0 ? 0.7 + 0.2 * rain : 0, snowfall > 0 ? 0.7 + 0.15 * snowfall : 0);
  // The night cools the valleys, and the sun takes the fog away again.
  const early = overDay(hour, outside, (like) => smooth(3, 5.5, like) * (1 - smooth(7.5, 10, like)));
  return { cover, rain, snowfall, snow, fog, mist: Math.min(1, early * (1 - 0.7 * Math.max(rain, snowfall)) * (kind === 'heat' ? 0.25 : 0.55) + 0.8 * fog), isStormy: kind === 'storm' };
}

/** Whether the sun is up, and not the moon. */
export const isSunUp = (hour: number, outside?: Outside) => {
  if (isNorth(outside?.lat)) return isNorthernSunUp(hour, outside.season ?? 'spring', outside.lat);
  const like = likeInSpring(hour, outside?.season);
  return like > sunrise && like < sunset;
};

/** The light on the way. Unlike in the yard, the moon goes over the sky, and clouds take a little of the sun. */
export function lightOn(hour: number, outside: Outside | undefined, { cover, rain, snowfall, isStormy }: Air): Light {
  const light = lightFor(hour, outside);
  const dull = rain || snowfall ? 0 : 0.4 * smooth(0.35, 0.8, cover);
  const from = isSunUp(hour, outside) ? light.from : isNorth(outside?.lat) ? northernMoon(hour) : moonAt(likeInSpring(hour, outside?.season));
  // Under dark clouds, everything is darker and more even.
  const dark = Math.max(rain * 0.3, snowfall * 0.12, isStormy ? 0.42 : 0);
  const dim = (c: Rgb, share: number): Rgb => c.map((v) => v * (1 - dark * share)) as Rgb;
  return { ...light, from, sky: dim(light.sky, 1), horizon: dim(light.horizon, 0.8), sunPower: light.sunPower * (1 - dull) * (1 - dark), softPower: light.softPower * (1 + 0.2 * dull) * (1 - 0.6 * dark) };
}

/** Direction to the moon. It rises where the sun has risen, and is highest in the middle of the night. */
function moonAt(hour: number): Light['from'] {
  const angle = ((((hour - sunset + 24) % 24) / (24 - sunset + sunrise)) * Math.PI);
  const [x, y, z] = [Math.cos(angle) * 0.9, 0.62 + 0.25 * Math.sin(angle), 0.6];
  const long = Math.hypot(x, y, z);
  return [x / long, y / long, z / long];
}

/** Where one sees the sun or the moon. The light comes from higher up than it really does, or everything would be in the shade. */
export function discOf([x, y, z]: Light['from'], isSun: boolean): Light['from'] {
  const low = isSun ? Math.max(0.015, y * y * 0.8 - 0.015) : y * 0.42;
  const long = Math.hypot(x, low, z);
  return [x / long, low / long, z / long];
}

/** How much the sky glows in the morning and in the evening. */
export function duskAt(hour: number, outside: Outside | undefined, { cover, fog }: Air): number {
  const near = (like: number, at: number) => 1 - smooth(0.25, 1.9, Math.abs(like - at));
  return overDay(hour, outside, (like) => Math.max(near(like, sunrise + 0.35), near(like, sunset - 0.35))) * (1 - 0.75 * smooth(0.55, 0.95, cover)) * (1 - 0.7 * fog);
}

/** The share of the windows with light. In the middle of the night, almost everybody sleeps. */
export function awakeAt(hour: number): number {
  const steps = [[0, 0.24], [2, 0.12], [4.5, 0.12], [6.5, 0.5], [17, 0.45], [19.5, 0.62], [22, 0.55], [24, 0.24]] as const;
  const i = Math.max(1, steps.findIndex(([at]) => hour < at));
  const [[a, from], [b, to]] = [steps[i - 1]!, steps[i]!];
  return from + ((hour - a) / (b - a)) * (to - from);
}

/** A flash far away: how bright it is now, and where in radians. */
export interface Flash { bright: number; turn: number; /** Which one it is, so that each looks a little different. */ id: number }
/** Seconds in which there is at most one flash. One flashes softly and at most twice, because quick flashing is bad for some people. */
const slot = 14;

export function flashAt(seconds: number): Flash | null {
  const id = Math.floor(seconds / slot);
  if (chance(id, 3, 71) < 0.3) return null;
  const since = seconds - id * slot - 1.5 - chance(id, 4, 71) * (slot - 4);
  if (since < 0 || since > 1.1) return null;
  const pulse = (at: number, long: number) => (since < at ? 0 : Math.max(0, 1 - (since - at) / long));
  return { bright: Math.max(pulse(0, 0.32), chance(id, 5, 71) < 0.5 ? 0.7 * pulse(0.55, 0.5) : 0), turn: chance(id, 6, 71) * Math.PI * 2, id };
}
