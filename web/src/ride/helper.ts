import type { ServiceLook } from '../garage/models/service';
import type { Clock } from './stand';

// The service truck that comes to a broken vehicle, and the mechanic who gets out of it, as plain numbers. All places are metres: ahead of
// the origin of the broken truck, and to the right of its lane.

export interface Helper {
  look: ServiceLook;
  /** Where its origin stands behind the broken one, and how far beside the lane. */
  ahead: number;
  side: number;
  /** Where the mechanic works, and where he looks: 0 is along the road, 90 to the left. */
  work: { ahead: number; side: number; turn: number; /** On one knee, or standing and bent over the engine. */ isLow: boolean };
}

/** Seconds: from this long before, one can see it coming, and it leaves this long before the broken one drives on. */
const [comes, leaves] = [11, 9];
/** Metres of the way on which it moves from the lane to the side of the road, and back. */
const [turnsIn, turnsOut] = [30, 12];
const soft = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

/** How far beside the lane it is, where it comes from behind and where it drives off. */
export const sideOf = ({ ahead, side }: Pick<Helper, 'ahead' | 'side'>, at: number, isLeaving: boolean): number =>
  side * (1 - soft(isLeaving ? (at - ahead) / turnsOut : (ahead - at - 3) / turnsIn));

export interface HelperPose { ahead: number; isLeaving: boolean; isThere: boolean; /** It stands behind the broken one. */ isParked: boolean }

export function helperAt({ ahead }: Pick<Helper, 'ahead'>, { help, rest, left }: Pick<Clock, 'help' | 'rest' | 'left'>): HelperPose {
  const coming = Math.max(0, Math.min(1, help / comes));
  const going = Math.max(0, leaves - rest);
  const on = 1.4 * going * going;
  return { ahead: ahead - coming * coming * 170 + on, isLeaving: going > 0, isThere: help <= comes && on < 300 && left === null, isParked: coming === 0 && going === 0 };
}

export interface MechanicPose { ahead: number; side: number; /** Degrees to the left. */ turn: number; doing: 'walk' | 'work'; /** From 0 to 1, while he gets down on his knee and up again. */ low: number; /** Metres that he has walked. */ walked: number }

/** Metres in a second. */
const walks = 1.5;
/** The legs swing by this much for each metre. */
export const strides = 4.1;

/** He gets out, walks along the side of the truck, works, and is back in his cab before it leaves. Null while he sits in it. */
export function mechanicAt({ ahead, side, work }: Helper, { help, rest, left }: Pick<Clock, 'help' | 'rest' | 'left'>): MechanicPose | null {
  const [since, until] = [-help - 1.6, rest - leaves - 1.4];
  if (since < 0 || until < 0 || left !== null) return null;
  // Beside his door, along the truck, around its corner if he works in front of it, and to his place
  const points: [number, number][] = [[ahead + 2.1, side - 1.75], [ahead + 5, side - 1.85], [work.ahead + (work.side > side - 1.8 ? 0.35 : -1.5), Math.min(side - 1.85, work.side)], [work.ahead, work.side]];
  const parts = points.slice(1).map(([x, z], i) => Math.hypot(x - points[i]![0], z - points[i]![1]));
  const long = parts.reduce((a, b) => a + b, 0);
  // With little time, he hurries.
  const speed = Math.max(walks, (long * 2) / Math.max(1, (since + until) * 0.7));
  const isBack = until < long / speed && until < since;
  const walked = Math.min(long, (isBack ? until : since) * speed);
  if (walked >= long) {
    const low = work.isLow ? soft(Math.min(since - long / speed, until - long / speed) / 0.9) : 0;
    return { ahead: work.ahead, side: work.side, turn: work.turn, doing: 'work', low, walked: long };
  }
  let [i, rest_] = [0, walked];
  while (i < parts.length - 1 && rest_ > parts[i]!) rest_ -= parts[i++]!;
  const [[x, z], [tx, tz]] = [points[i]!, points[i + 1]!];
  const t = rest_ / (parts[i] || 1);
  const turn = (Math.atan2(-(tz - z), tx - x) * 180) / Math.PI + (isBack ? 180 : 0);
  return { ahead: x + (tx - x) * t, side: z + (tz - z) * t, turn, doing: 'walk', low: 0, walked: isBack ? 2 * long - walked : walked };
}

/** A mechanic of a workshop. `side` is that of the vehicle at which he works. */
export interface Fitter { side: number; work: Helper['work'] }

/** He is at work when the truck comes, and steps aside before it drives off. */
export function fitterAt({ side, work }: Fitter, { rest, left }: Pick<Clock, 'rest' | 'left'>): MechanicPose {
  const [ahead, across] = [1.3, 2.9];
  const long = Math.hypot(ahead, side + across - work.side);
  // The last step ends with both feet on the ground.
  const pace = Math.round((long * strides) / Math.PI) * (Math.PI / strides / long);
  const walked = left !== null ? long : Math.max(0, Math.min(long, (7 - rest) * walks));
  if (walked === 0) return { ahead: work.ahead, side: work.side, turn: work.turn, doing: 'work', low: 0, walked: 0 };
  const t = walked / long;
  return { ahead: work.ahead + ahead * t, side: work.side + (side + across - work.side) * t, turn: t < 1 ? -65 : 100, doing: 'walk', low: 0, walked: walked * pace };
}

/** The front and the back end of a vehicle, in metres ahead of its origin. */
export type Ends = readonly [front: number, back: number];

/** Where something is broken. Everything on the left side is where one can see it. */
export function workAt(cause: string | null | undefined, side: number, [front]: Ends): Helper['work'] {
  const isTruck = front > 3;
  const beside = side - 1.95;
  switch (cause) {
    case 'flat_tyre': return { ahead: isTruck ? 3.4 : 1.4, side: beside, turn: -90, isLow: true };
    case 'battery': return { ahead: isTruck ? 1.5 : 0.2, side: beside, turn: -90, isLow: true };
    default: return { ahead: front + 0.62, side: side - 0.35, turn: 180, isLow: false };
  }
}
