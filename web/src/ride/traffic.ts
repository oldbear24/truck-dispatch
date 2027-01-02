import type { RoadKind } from './road';
import { step } from './path';

// Other cars, as plain numbers. They belong to nobody and only make the road alive.

/** A car on a lane between the truck and a camera at its side. It would hide the truck. */
export const isBetween = ({ side }: Pick<Car, 'side'>) => side > -9;

export interface Car { /** From 0 to 1. It is smaller where its road begins or ends. */ size: number; /** Samples in front of the truck. */ ahead: number; /** Metres to the right of its lane. */ side: number; /** 1 for the same direction, and -1 for the other one. */ way: 1 | -1; shade: number; /** The same as long as it is there. */ id: number }

/** How many come towards the truck and how many overtake it, in a window of some samples around it. */
const flows = [
  { count: 7, room: 210, metres: -33, way: -1, seed: 0.13 },
  { count: 2, room: 210, metres: 31, way: 1, seed: 0.57 },
] as const;

const wrap = (v: number, room: number) => ((v % room) + room) % room;

/** Samples to both sides of a car that decide about its lane. */
const around = 8;
/** What a road is for the cars. A short slip road between two other ones is only a part of them. */
function laneAt(kindAt: (at: number) => RoadKind | undefined, at: number): RoadKind | undefined {
  const kind = kindAt(at);
  if (kind !== 'ramp') return kind;
  const [before, after] = [kindAt(at - 10), kindAt(at + 10)];
  return before && after && before !== 'ramp' && after !== 'ramp' ? 'road' : kind;
}
/** Metres to the right of the lane of the truck, or null where nobody drives. */
function sideAt(kind: RoadKind | undefined, way: 1 | -1): number | null {
  const isWide = kind === 'motorway' || kind === 'dual';
  if (!kind || kind === 'ramp' || kind === 'street' || (way > 0 && !isWide)) return null;
  return way > 0 ? -3.75 : kind === 'motorway' ? -15.5 : kind === 'dual' ? -15 : -3.7;
}

/** The cars at a time in seconds. Each one keeps its speed, so no picture depends on the one before. */
export function carsAt(at: number, seconds: number, kindAt: (at: number) => RoadKind | undefined): Car[] {
  return flows.flatMap(({ count, room, metres, way, seed }) => Array.from({ length: count }, (_, i): Car | null => {
    const start = ((i + 0.7 * ((i * 0.618 + seed) % 1)) / count) * room;
    const along = start + (metres * seconds) / step - at;
    const ahead = wrap(along, room) - 45;
    // Where two halves become one road, a car goes from its half to the other lane in some moments.
    let [size, side] = [0, 0];
    for (let k = -around; k <= around; k += 2) {
      const place = sideAt(laneAt(kindAt, at + ahead + k), way);
      if (place === null) continue;
      size += 2 / (2 * around + 2);
      side += place * (2 / (2 * around + 2));
    }
    if (size < 0.3) return null;
    side /= size;
    size = Math.min(1, (size - 0.3) / 0.4);
    return { ahead, side, size, way, shade: (i * 0.37 + seed) % 1, id: Math.floor(along / room) * 16 + i + (way > 0 ? 8 : 0) };
  }).filter((car) => car !== null));
}

/** Cars far ahead on a motorway, of which one sees only the lights at night. They drive about as fast as the truck. */
export function tailsAhead(at: number, seconds: number, kindAt: (at: number) => RoadKind | undefined): { ahead: number; side: number }[] {
  return Array.from({ length: 5 }, (_, i) => ({ ahead: 46 + i * 17 + 7 * Math.sin(seconds * (0.05 + 0.013 * i) + i * 2.4), side: i % 3 === 1 ? -3.75 : 0 }))
    .filter(({ ahead }) => { const kind = kindAt(at + ahead); return kind === 'motorway' || kind === 'dual'; });
}

/** Where cars come from. */
export const nations: readonly string[] = ['DE', 'CZ', 'PL', 'SK', 'AT', 'FI'];
/** So many different plates of each country are enough. */
export const numbersPerNation = 11;

/** Most cars are from the country in which they drive, and some are guests. */
export function nationOf(id: number, here: string): string {
  const luck = (Math.imul(id + 977, 0x9e3779b1) >>> 0) / 2 ** 32;
  return luck < 0.18 ? nations[Math.floor((luck / 0.18) * nations.length)]! : nations.includes(here) ? here : 'DE';
}
