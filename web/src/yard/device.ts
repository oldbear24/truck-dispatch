import type { Size } from './framing';

/** How much a device can do: everything, a simpler picture without moving trucks, or only the still background. */
export type Level = 'full' | 'light' | 'still';

/** Longest time for one picture, in milliseconds. A longer one would hold up the rest of the page. */
const longest = { full: 25, light: 50 };
/** Most points in one picture. More cost a lot of memory and are hard to see. */
const mostPoints = { full: 3_700_000, light: 1_400_000 };
/** A device can get faster, for example with a new driver, so it is measured again some day. */
const forgetAfter = 30 * 24 * 3_600_000;

const lower = { full: 'light', light: 'still' } as const;

/** The level after measuring some pictures of a level. One slow picture among them does not count. */
export function levelAfter(level: 'full' | 'light', times: readonly number[]): Level {
  const middle = times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!;
  return middle <= longest[level] ? level : lower[level];
}

export function sharpness({ width, height }: Size, devicePixels: number, level: 'full' | 'light'): number {
  const most = Math.sqrt(mostPoints[level] / Math.max(1, width * height));
  return Math.min(devicePixels, level === 'full' ? 2 : 1, most);
}

/** Reads a remembered level. Null if there is none or it is too old. */
export function recall(text: string | null, now: number): Level | null {
  try {
    const { level, at } = JSON.parse(text ?? 'null') as { level: Level; at: number };
    return ['full', 'light', 'still'].includes(level) && now - at < forgetAfter ? level : null;
  } catch {
    return null;
  }
}

const key = 'truck-dispatch-yard-3d';

// Storage can be switched off in the browser. The device is then measured on every visit.
export function recallLevel(): Level | null {
  try {
    return recall(localStorage.getItem(key), Date.now());
  } catch {
    return null;
  }
}

export function rememberLevel(level: Level): void {
  try {
    localStorage.setItem(key, JSON.stringify({ level, at: Date.now() }));
  } catch { /* nothing is remembered */ }
}
