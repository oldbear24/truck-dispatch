import { type Path, spotAt, step } from './path';

// Where the camera is, as plain numbers.

export type View = 'beside' | 'behind';

/** A place beside the way: metres in front of the truck, to its right, and above the road. */
interface Offset { ahead: number; side: number; up: number }
interface Pose { from: Offset; to: Offset; /** The opening from top to bottom, in degrees. */ lens: number }

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixOffset = (a: Offset, b: Offset, t: number): Offset => ({ ahead: mix(a.ahead, b.ahead, t), side: mix(a.side, b.side, t), up: mix(a.up, b.up, t) });
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** On a narrow screen, a truck from the side would be tiny. There the camera stands more in front of it, or further behind. */
export function poseFor(view: View, aspect: number): Pose {
  const narrow = clamp((1.5 - aspect) / 0.95, 0, 1);
  if (view === 'behind') {
    return { from: mixOffset({ ahead: -27, side: -4.6, up: 6 }, { ahead: -31, side: -4.2, up: 6.4 }, narrow), to: mixOffset({ ahead: 20, side: 0.6, up: 1.2 }, { ahead: 14, side: 0.4, up: 0.6 }, narrow), lens: mix(40, 50, narrow) };
  }
  const wide = (2 * Math.atan(Math.tan((32 * Math.PI) / 180) / aspect) * 180) / Math.PI;
  return { from: mixOffset({ ahead: 3.5, side: -18.5, up: 4.2 }, { ahead: 17.5, side: -9.5, up: 3.6 }, narrow), to: mixOffset({ ahead: -2, side: 0, up: 2.6 }, { ahead: -1.5, side: 1.2, up: 1.4 }, narrow), lens: clamp(wide, 30, 52) };
}

/** Between two views. `t` goes from 0 to 1. */
export function between(a: Pose, b: Pose, t: number): Pose {
  const soft = t * t * (3 - 2 * t);
  return { from: mixOffset(a.from, b.from, soft), to: mixOffset(a.to, b.to, soft), lens: mix(a.lens, b.lens, soft) };
}

/** Turns an offset into a place in metres. A bend is softer for the camera than for the truck. */
export function placeOf(path: Path, at: number, { ahead, side, up }: Offset, height: number): [x: number, y: number, z: number] {
  const there = at + ahead / step;
  let [x, z, dx, dz] = [0, 0, 0, 0];
  for (const k of [-4, -2, 0, 2, 4]) {
    const spot = spotAt(path, there + k);
    [x, z, dx, dz] = [x + spot.x / 5, z + spot.z / 5, dx + spot.dx, dz + spot.dz];
  }
  const long = Math.hypot(dx, dz) || 1;
  return [x - (dz / long) * side, height + up, z + (dx / long) * side];
}
