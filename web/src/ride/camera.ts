import { type Path, spotAt, step } from './path';

// Where the camera is, as plain numbers.

/** From the driver's side, from behind, from above, or from the other side in front, where the dog looks out of the window. */
export type View = 'beside' | 'behind' | 'bird' | 'dog';

/** What one looks at where a truck stops: along the road, at the trouble in front, at everything behind the truck, at those who help it, or between the truck and a ramp. */
export type Look = 'ahead' | 'trouble' | 'around' | 'help' | 'ramp';
const looks: Record<Look, [wide: Pose, narrow: Pose]> = {
  ahead: [{ from: { ahead: -13, side: -18, up: 6.2 }, to: { ahead: 14, side: 0.5, up: 1.6 }, lens: 38 }, { from: { ahead: -21, side: -9.5, up: 6.3 }, to: { ahead: 16, side: 0, up: 0.8 }, lens: 52 }],
  trouble: [{ from: { ahead: -8, side: -15.5, up: 6.6 }, to: { ahead: 20, side: 0.5, up: 0.3 }, lens: 40 }, { from: { ahead: -19, side: -9, up: 8 }, to: { ahead: 19, side: 0, up: 0 }, lens: 50 }],
  around: [{ from: { ahead: 21, side: -16, up: 9.5 }, to: { ahead: -0.5, side: 3, up: 0.9 }, lens: 40 }, { from: { ahead: 26, side: -15, up: 10.5 }, to: { ahead: 5, side: 3, up: 0.5 }, lens: 57 }],
  ramp: [{ from: { ahead: 25, side: -1.5, up: 9 }, to: { ahead: 1, side: 3.4, up: 1.4 }, lens: 42 }, { from: { ahead: 27, side: -3, up: 11 }, to: { ahead: 0, side: 3, up: 0.8 }, lens: 50 }],
  help: [{ from: { ahead: 10, side: -21, up: 6 }, to: { ahead: -8.5, side: 1, up: 1.3 }, lens: 43 }, { from: { ahead: 27, side: -14, up: 9 }, to: { ahead: -7, side: 0.5, up: 0.8 }, lens: 54 }],
};

/** The view from the side while the truck stands. */
export function poseAt(look: Look, aspect: number): Pose {
  const [wide, narrow] = looks[look];
  return between(wide, narrow, clamp((1.5 - aspect) / 0.95, 0, 1));
}

/** From behind, but over the service truck that stands behind the broken one. */
export const poseOverHelp = (aspect: number): Pose => between({ from: { ahead: -44, side: -8.5, up: 8.6 }, to: { ahead: -4, side: 0.4, up: 0.8 }, lens: 37 }, { from: { ahead: -47, side: -6.5, up: 10 }, to: { ahead: -6, side: 0.4, up: 0.4 }, lens: 46 }, clamp((1.5 - aspect) / 0.95, 0, 1));

/** Metres by which the camera has to be higher at a sample, so that neither a hill nor another part of the road hides the truck. */
export function liftFor(path: Path, at: number, view: 'beside' | 'behind', heightAt: (at: number) => number, topAt: (x: number, z: number) => number): number {
  const { from } = poseFor(view, 1.6);
  const [x, y, z] = placeOf(path, at, from, heightAt);
  let lift = 0;
  // The road under the truck and a little of it in front and behind
  for (const more of [-2, 0, 2]) {
    const spot = spotAt(path, at + more);
    const goal = heightAt(at + more) + (more ? 0.5 : 0.9);
    for (let t = 0; t < 0.9; t += 0.07) {
      const top = topAt(x + (spot.x - x) * t, z + (spot.z - z) * t) + 1.6 * (1 - t) + 0.1;
      lift = Math.max(lift, (top - y - (goal - y) * t) / (1 - t));
    }
  }
  return Math.min(lift, highest);
}
const highest = 22;

/**
 * Where the camera looks. In a hairpin bend, the place ahead of the truck can be so far to the side that the truck itself would leave the
 * picture. Then it looks less far ahead. Places are counted from the truck, and `half` is half of the opening from side to side, in radians.
 */
export function keepInSight(from: Vec, to: Vec, half: number): Vec {
  const turnTo = ([x, , z]: Vec) => Math.atan2(z - from[2], x - from[0]);
  const own = turnTo([0, 0, 0]);
  const away = (goal: Vec) => { const turn = turnTo(goal) - own; return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))); };
  for (let t = 0; t < 1; t += 0.05) {
    const goal: Vec = [to[0] * (1 - t), to[1] * (1 - t) + 1.4 * t, to[2] * (1 - t)];
    if (away(goal) < half * 0.62) return goal;
  }
  return [0, 1.4, 0];
}
type Vec = [x: number, y: number, z: number];

/** Moves a view to the side with the truck, and slowly to and fro while it stands. */
export function moved(pose: Pose, side: number, sway: number): Pose {
  const by = (o: Offset, ahead: number): Offset => ({ ahead: o.ahead + ahead, side: o.side + side, up: o.up });
  return { from: by(pose.from, sway), to: by(pose.to, 0), lens: pose.lens };
}

/** A place beside the way: metres in front of the truck, to its right, and above the road. */
interface Offset { ahead: number; side: number; up: number }
export interface Pose { from: Offset; to: Offset; /** The opening from top to bottom, in degrees. */ lens: number }

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixOffset = (a: Offset, b: Offset, t: number): Offset => ({ ahead: mix(a.ahead, b.ahead, t), side: mix(a.side, b.side, t), up: mix(a.up, b.up, t) });
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** On a narrow screen, a truck from the side would be tiny. There the camera stands more in front of it, or further behind. */
/** `front` is how far the front end is ahead, in metres, for a look at the cab. */
export function poseFor(view: View, aspect: number, front = 4.8): Pose {
  if (view === 'dog') return { from: { ahead: front + 4.6, side: 5, up: front > 4 ? 2.9 : 2.1 }, to: { ahead: front - 1.8, side: 0.5, up: front > 4 ? 2 : 1.4 }, lens: aspect < 1 ? 58 : 34 };
  const narrow = clamp((1.5 - aspect) / 0.95, 0, 1);
  // The view from above has its own camera, see bird.ts. On the way there, it comes from behind the truck.
  if (view === 'behind' || view === 'bird') {
    return { from: mixOffset({ ahead: -27, side: -4.6, up: 6 }, { ahead: -31, side: -4.2, up: 6.4 }, narrow), to: mixOffset({ ahead: 20, side: 0.6, up: 1.2 }, { ahead: 14, side: 0.4, up: 0.6 }, narrow), lens: mix(40, 50, narrow) };
  }
  const wide = (2 * Math.atan(Math.tan((32 * Math.PI) / 180) / aspect) * 180) / Math.PI;
  return { from: mixOffset({ ahead: 3.5, side: -19, up: 5.8 }, { ahead: 17.5, side: -9.5, up: 4.4 }, narrow), to: mixOffset({ ahead: -2, side: 0, up: 2.5 }, { ahead: -1.5, side: 1.2, up: 1.4 }, narrow), lens: clamp(wide, 30, 52) };
}

/** In a tunnel, the camera has to stay under its roof. */
export const poseInTunnel = (aspect: number): Pose => ({ from: { ahead: -24, side: -3.6, up: 4.3 }, to: { ahead: 18, side: -0.4, up: 1.4 }, lens: aspect < 1 ? 54 : 46 });
/** The same behind a service truck, past which one sees the broken one. */
export const poseBehindHelpInTunnel = (aspect: number): Pose => ({ from: { ahead: -44, side: -3.6, up: 4.9 }, to: { ahead: -4, side: 0.6, up: 1.2 }, lens: aspect < 1 ? 46 : 37 });

/** Between two views. `t` goes from 0 to 1. */
export function between(a: Pose, b: Pose, t: number): Pose {
  const soft = t * t * (3 - 2 * t);
  return { from: mixOffset(a.from, b.from, soft), to: mixOffset(a.to, b.to, soft), lens: mix(a.lens, b.lens, soft) };
}

/** Turns an offset into a place in metres. A bend is softer for the camera than for the truck. */
export function placeOf(path: Path, at: number, { ahead, side, up }: Offset, heightAt: (at: number) => number): [x: number, y: number, z: number] {
  const there = at + ahead / step;
  let [x, y, z, dx, dz] = [0, 0, 0, 0, 0];
  for (const k of [-4, -2, 0, 2, 4]) {
    const spot = spotAt(path, there + k);
    [x, y, z, dx, dz] = [x + spot.x / 5, y + heightAt(there + k) / 5, z + spot.z / 5, dx + spot.dx, dz + spot.dz];
  }
  const long = Math.hypot(dx, dz) || 1;
  return [x - (dz / long) * side, y + up, z + (dx / long) * side];
}

/** What the camera sees from above: its place, where it looks, and half of its opening in radians. */
export interface Eye { x: number; z: number; dx: number; dz: number; half: number; /** Trees and houses further away than this, in metres, do not count for it. */ far?: number }

/** The truck may go this far, in metres, before the land is looked through again. */
export const stride = 40;

/** Finds what the camera can see now and on its next metres, so that everything else is not drawn. */
export class Seen {
  /** For each eye two lines, with the seen side where a * x + b * z + c is above 0. */
  private readonly lines: [a: number, b: number, c: number][][];

  constructor(private eyes: readonly Eye[]) {
    this.lines = eyes.map(({ x, z, dx, dz, half }) => {
      // From further behind and with a wider look, it also sees what it will see soon, and around the next bend.
      const [ex, ez, turn] = [x - dx * 1.7 * stride, z - dz * 1.7 * stride, Math.min(1.5, half + 0.2)];
      return [turn, -turn].map((t) => {
        const [ux, uz] = [dx * Math.cos(t) - dz * Math.sin(t), dx * Math.sin(t) + dz * Math.cos(t)];
        const side = Math.sign(-uz * dx + ux * dz);
        const [a, b] = [-uz * side, ux * side];
        return [a, b, -(a * ex + b * ez)];
      });
    });
  }

  /** Whether something that stands at a place is worth drawing. */
  hasThing(x: number, z: number): boolean {
    return this.lines.some((lines, i) => {
      const { far, x: ex, z: ez } = this.eyes[i]!;
      return (far === undefined || Math.hypot(ex - x, ez - z) < far) && lines.every(([a, b, c]) => a * x + b * z + c > -12);
    });
  }

  /** Whether one of some points can be seen, or something between them. Points come as x, z, x, z ... */
  has(points: readonly number[], more = 0): boolean {
    return this.lines.some((lines) => lines.every(([a, b, c]) => {
      for (let i = 0; i < points.length; i += 2) if (a * points[i]! + b * points[i + 1]! + c > -more) return true;
      return false;
    }));
  }
}
