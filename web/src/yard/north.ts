import { type Light, lightAt, type Rgb, sunrise, sunset } from './light';
import type { Season } from './outside';

// The sun of the far north. Elsewhere, each season has one time at which the sun rises. Near the Arctic Circle that is not enough: in
// summer it does not set at all, and in winter it stays below the trees at noon. So here its height decides about the light.

/** North of here. All cities south of it have the days of `outside.ts`. */
const begins = 57;
export const isNorth = (lat: number | undefined): lat is number => lat !== undefined && lat > begins;
/** What the weather of a place has to know about it. In steps, so that a truck does not change it all the time. */
export const northOf = (lat: number | undefined): { lat?: number } => (isNorth(lat) ? { lat: Math.round(lat * 4) / 4 } : {});

/** How far the sun stands north of the equator. A little more than in real life in summer and winter, so that Rovaniemi has both kinds of days. */
const tilts: Record<Season, number> = { spring: 15, summer: 24.5, autumn: 1.5, winter: -24.5 };
const noon = 13;
const rad = Math.PI / 180;

/** Height of the sun over the land, in degrees. */
export function sunHeight(hour: number, season: Season, lat: number): number {
  const [tilt, turn] = [tilts[season] * rad, (hour - noon) * 15 * rad];
  return Math.asin(Math.sin(lat * rad) * Math.sin(tilt) + Math.cos(lat * rad) * Math.cos(tilt) * Math.cos(turn)) / rad;
}

type Steps = readonly (readonly [number, number])[];
/** The hours of a spring day, before and after noon, at which the sun of `lightAt` stands as high. */
const before: Steps = [[-9, 4.75], [0, sunrise], [10, 7], [30, 10], [55, noon]];
const after: Steps = [[-9, 21.5], [0, sunset], [8, 19], [25, 16.5], [55, noon]];
function along(steps: Steps, at: number): number {
  const v = Math.max(steps[0]![0], Math.min(steps.at(-1)![0], at));
  const i = Math.max(1, steps.findIndex(([to]) => v <= to));
  const [[a, from], [b, to]] = [steps[i - 1]!, steps[i]!];
  return from + ((v - a) / (b - a)) * (to - from);
}

const smooth = (from: number, to: number, v: number) => { const t = Math.max(0, Math.min(1, (v - from) / (to - from))); return t * t * (3 - 2 * t); };
/** How much of the evening is in an hour. It changes slowly at noon and at midnight, when a low sun goes from one side to the other. */
const evening = (hour: number) => (hour < 4 ? 1 - smooth(-1.5, 1.5, hour) : hour < 19 ? smooth(noon - 2.5, noon + 2.5, hour) : 1 - smooth(22.5, 25.5, hour));

/** Something that depends on the hour of a spring day. */
export function inNorth(hour: number, season: Season, lat: number, value: (like: number) => number): number {
  const [height, late] = [sunHeight(hour, season, lat), evening(hour)];
  return (1 - late) * value(along(before, height)) + late * value(along(after, height));
}

export const isNorthernSunUp = (hour: number, season: Season, lat: number) => sunHeight(hour, season, lat) > 0;

/** Once round the sky in a day, because in winter it can be up for all of it. */
export function northernMoon(hour: number): Light['from'] {
  const angle = (((hour - 18 + 24) % 24) / 12) * Math.PI;
  return unit([Math.cos(angle) * 0.9, 0.62 + 0.25 * Math.sin(angle), 0.6]);
}

function unit([x, y, z]: Light['from']): Light['from'] {
  const long = Math.hypot(x, y, z);
  return [x / long, y / long, z / long];
}

/** As `lightAt`, for a season and a place in the north. */
export function northernLight(hour: number, season: Season, lat: number): Light {
  const [height, late] = [sunHeight(hour, season, lat), evening(hour)];
  const [a, b] = [lightAt(along(before, height)), lightAt(along(after, height))];
  const mix = (v: number, w: number) => v + (w - v) * late;
  const blend = (v: Rgb, w: Rgb): Rgb => [mix(v[0], w[0]), mix(v[1], w[1]), mix(v[2], w[2])];
  // From the east in the morning and from the west in the evening, always over the street as in `lightAt`.
  const east = -Math.sin((hour - noon) * 15 * rad);
  return {
    from: height > 0 ? unit([east, Math.max(0.08, Math.min(1, height / 55) ** 0.7 * 0.95), 0.5 + 0.5 * Math.abs(east)]) : a.from,
    sun: blend(a.sun, b.sun), sunPower: mix(a.sunPower, b.sunPower), sky: blend(a.sky, b.sky), horizon: blend(a.horizon, b.horizon),
    above: blend(a.above, b.above), below: blend(a.below, b.below), softPower: mix(a.softPower, b.softPower), lamps: mix(a.lamps, b.lamps),
  };
}
