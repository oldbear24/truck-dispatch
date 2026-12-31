import { type Frame, shorter } from './path';
import { placeOnMap, steeper } from './relief';

// What grows on a mountain, by its real height.

/** Metres on the screen for one real metre of height. */
export const upright = steeper / shorter;

/** Degrees north, and the real metres above the sea where the forest ends: the Alps, the Tatras and the Giant Mountains. */
const treeLines = [[47.4, 2000], [49.15, 1500], [50.75, 1280], [54, 1000]] as const;

/** Real metres above the sea where the forest ends. Further north it is colder, so that is lower. */
export function treeLineAt(lat: number): number {
  const next = treeLines.findIndex(([north]) => lat < north);
  if (next === 0) return treeLines[0][1];
  if (next < 0) return treeLines.at(-1)![1];
  const [[a, high], [b, low]] = [treeLines[next - 1]!, treeLines[next]!];
  return high + ((low - high) * (lat - a)) / (b - a);
}

/** The same for a place on the screen, in metres of the screen. */
export const treeLineOn = (frame: Frame, x: number, z: number): number => treeLineAt(placeOnMap(frame, x, z)[1]) * upright;

/** From 0 to 1: how much this is a land of mountains, if its lowest and its highest place are this far apart. Low hills are none. */
export function mountainsFrom(low: number, high: number): number {
  const t = Math.max(0, Math.min(1, ((high - low) / upright - 480) / 420));
  return t * t * (3 - 2 * t);
}
