/** What a device can show: everything, a simpler picture, or only a drawing that does not turn smoothly. */
export type Level = 'full' | 'light' | 'still';

/** Most milliseconds for one picture. The view draws only when something changes, so it may take longer than in a film. */
const longest = { full: 45, light: 90 };
const lower = { full: 'light', light: 'still' } as const;

/** The level after measuring a few pictures. A single slow one does not count. */
export function levelAfter(level: 'full' | 'light', times: readonly number[]): Level {
  const middle = times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!;
  return middle <= longest[level] ? level : lower[level];
}

const mostPoints = 3_000_000;

/** Points per pixel of the page. */
export const sharpness = ({ width, height }: { width: number; height: number }, devicePixels: number, level: Level) =>
  Math.min(devicePixels, level === 'full' ? 2 : 1, Math.sqrt(mostPoints / Math.max(1, width * height)));

const key = 'truck-dispatch-garage-3d';
/** A device can get faster, for example with a new driver, so it is measured again some day. */
const forgetAfter = 30 * 24 * 3_600_000;

// Storage can be switched off in the browser. The device is then measured every time.
export function recallLevel(now = Date.now(), of = key): Level | null {
  try {
    const { level, at } = JSON.parse(localStorage.getItem(of) ?? 'null') as { level: Level; at: number };
    return ['full', 'light', 'still'].includes(level) && now - at < forgetAfter ? level : null;
  } catch {
    return null;
  }
}

export function rememberLevel(level: Level, of = key): void {
  try {
    localStorage.setItem(of, JSON.stringify({ level, at: Date.now() }));
  } catch { /* nothing is remembered */ }
}
