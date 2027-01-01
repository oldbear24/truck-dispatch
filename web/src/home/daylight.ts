import type { Rgb } from '../yard/light';
import { lightFor, type Outside } from '../yard/outside';

// What one sees of the day in the flat: the sky behind the windows, and how much light comes from outside.

/** Two CSS colours, as the sky is just above the roofs and higher up. */
export type Sky = readonly [low: string, high: string];
export interface Daylight { sky: Sky; /** 0 at night, 1 by day. */ day: number }

const steps = 12;
const inSteps = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * steps) / steps;
const css = (colour: Rgb) => `#${colour.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
const brightness = ([r, g, b]: Rgb) => r * 0.3 + g * 0.55 + b * 0.15;

/** It changes in steps, because the windows are a part of the model, and nobody needs a new one for every minute. */
export function daylightAt(hour: number, outside?: Outside): Daylight {
  const { sky, horizon } = lightFor(hour, outside);
  const between = (t: number) => horizon.map((v, i) => inSteps(v + (sky[i]! - v) * t)) as Rgb;
  return { sky: [css(between(0.08)), css(between(0.72))], day: inSteps((brightness(between(0.28)) - 0.17) / 0.5) };
}
export const usualSky: Sky = ['#d8ecfa', '#93c6f0'];
