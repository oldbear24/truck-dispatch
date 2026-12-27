import { wrapHour } from './clock';

/** Red, green and blue from 0 to 1, as in a CSS colour. */
export type Rgb = [number, number, number];

export interface Light {
  /** Direction from the ground to the sun or the moon. */
  from: [number, number, number];
  sun: Rgb;
  sunPower: number;
  sky: Rgb;
  horizon: Rgb;
  /** Soft light from above and light thrown back by the ground. */
  above: Rgb;
  below: Rgb;
  softPower: number;
  /** How much the lamps are switched on, from 0 to 1. */
  lamps: number;
}

const sunrise = 5.5;
const sunset = 20.5;
const moon: Light['from'] = [-0.45, 0.72, 0.53];

type Colours = 'sun' | 'sky' | 'horizon' | 'above' | 'below';
type Key = { hour: number; sunPower: number; softPower: number; lamps: number } & Record<Colours, string>;

const night = { sun: '#a9c1ff', sky: '#0b1526', horizon: '#22334d', above: '#6d8cc4', below: '#27313f', sunPower: 0.85, softPower: 0.8, lamps: 1 };
const keys: Key[] = [
  { hour: 0, ...night },
  { hour: 4.75, ...night },
  { hour: 5.75, sun: '#ff9d66', sky: '#4a5f93', horizon: '#f2a67c', above: '#a3a9d0', below: '#574a4c', sunPower: 1.4, softPower: 0.9, lamps: 0.8 },
  { hour: 7, sun: '#ffcb94', sky: '#77a9de', horizon: '#ffdcb4', above: '#cfdcf2', below: '#8d7d6a', sunPower: 2.9, softPower: 1.15, lamps: 0 },
  { hour: 10, sun: '#fff0d8', sky: '#58a3ea', horizon: '#d6eaf8', above: '#dcebfb', below: '#8f8b7d', sunPower: 3.1, softPower: 1.25, lamps: 0 },
  { hour: 13, sun: '#fff8ea', sky: '#4a9bea', horizon: '#d8ecfa', above: '#e2effc', below: '#918e82', sunPower: 3.2, softPower: 1.3, lamps: 0 },
  { hour: 16.5, sun: '#ffeccb', sky: '#58a0e4', horizon: '#e4eaf0', above: '#dde8f6', below: '#908676', sunPower: 3.1, softPower: 1.2, lamps: 0 },
  { hour: 19, sun: '#ffbb7c', sky: '#6c8ccb', horizon: '#ffc998', above: '#d6d3ec', below: '#94786a', sunPower: 3.3, softPower: 1.45, lamps: 0 },
  { hour: 20.25, sun: '#ff8250', sky: '#3b4a80', horizon: '#ea8a6a', above: '#9498c8', below: '#4d4047', sunPower: 1.4, softPower: 1.1, lamps: 0.9 },
  { hour: 21.5, ...night },
  { hour: 24, ...night },
];

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** Sine of the sun's height, negative while it is below the horizon. */
function sunPath(hour: number): Light['from'] {
  const angle = ((hour - sunrise) / (sunset - sunrise)) * Math.PI;
  const [x, y, z] = [Math.cos(angle), Math.sin(angle) * 0.95, 0.5];
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/** The light in all 3D views for an hour of the game day. */
export function lightAt(time: number): Light {
  const hour = wrapHour(time);
  const next = keys.findIndex((k) => hour < k.hour);
  const a = keys[next - 1]!;
  const b = keys[next]!;
  const t = (hour - a.hour) / (b.hour - a.hour);
  const colour = (name: Colours): Rgb => {
    const [from, to] = [rgb(a[name]), rgb(b[name])];
    return [mix(from[0], to[0], t), mix(from[1], to[1], t), mix(from[2], to[2], t)];
  };

  const sun = sunPath(hour);
  const isSunUp = hour > sunrise && hour < sunset;
  // One light plays both sun and moon, so it has to be dark when they swap.
  const fade = isSunUp ? ease(sun[1] / 0.12) : ease(Math.min(Math.abs(hour - sunset), Math.abs(hour - sunrise), 1) / 0.8);
  return {
    from: isSunUp ? [sun[0], Math.max(sun[1], 0.08), sun[2]] : moon,
    sun: isSunUp ? colour('sun') : rgb(night.sun),
    sunPower: (isSunUp ? mix(a.sunPower, b.sunPower, t) : night.sunPower) * fade,
    sky: colour('sky'),
    horizon: colour('horizon'),
    above: colour('above'),
    below: colour('below'),
    softPower: mix(a.softPower, b.softPower, t),
    lamps: mix(a.lamps, b.lamps, t),
  };
}

export function partOfDay(time: number): 'Night' | 'Morning' | 'Day' | 'Evening' {
  const hour = wrapHour(time);
  if (hour < sunrise || hour >= 21) return 'Night';
  if (hour < 10) return 'Morning';
  return hour < 18 ? 'Day' : 'Evening';
}
