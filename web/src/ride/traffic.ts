import type { RoadKind } from './road';
import { step } from './path';

// Other cars, as plain numbers. They belong to nobody and only make the road alive.

/** A car on a lane between the truck and a camera at its side. It would hide the truck. */
export const isBetween = ({ side }: Pick<Car, 'side'>) => side > -9;

export interface Car { /** Samples in front of the truck. */ ahead: number; /** Metres to the right of its lane. */ side: number; /** 1 for the same direction, and -1 for the other one. */ way: 1 | -1; shade: number }

/** How many come towards the truck and how many overtake it, in a window of some samples around it. */
const flows = [
  { count: 7, room: 210, metres: -33, way: -1, seed: 0.13 },
  { count: 2, room: 210, metres: 31, way: 1, seed: 0.57 },
] as const;

const wrap = (v: number, room: number) => ((v % room) + room) % room;

/** The cars at a time in seconds. Each one keeps its speed, so no picture depends on the one before. */
export function carsAt(at: number, seconds: number, kindAt: (at: number) => RoadKind | undefined): Car[] {
  return flows.flatMap(({ count, room, metres, way, seed }) => Array.from({ length: count }, (_, i): Car | null => {
    const start = ((i + 0.7 * ((i * 0.618 + seed) % 1)) / count) * room;
    const ahead = wrap(start + (metres * seconds) / step - at, room) - 45;
    const kind = kindAt(at + ahead);
    const isWide = kind === 'motorway' || kind === 'dual';
    if (!kind || kind === 'ramp' || kind === 'street' || (way > 0 && !isWide)) return null;
    const side = way > 0 ? -3.75 : kind === 'motorway' ? -15.5 : kind === 'dual' ? -15 : -3.7;
    return { ahead, side, way, shade: (i * 0.37 + seed) % 1 };
  }).filter((car) => car !== null));
}
