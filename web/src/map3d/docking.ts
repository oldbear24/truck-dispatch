import type { Footprint } from './footprints';

// How a truck drives from the gate to its place: along the front, past the place, and then backwards into it. Seen from the place, in metres.

export interface Pose { x: number; z: number; /** As in the yard: at 0 it looks along X, and at -90 degrees to the street. */ turn: number }
type Point = readonly [x: number, z: number];

/** Half the length of a truck, and how far beside its place it stops before it goes back. */
const [half, beside] = [6.3, 10];
/** The share of the time until it goes back. */
const forward = 0.55;

const soft = (t: number) => t * t * (3 - 2 * t);
/** A curve through two points with their directions, and the way it goes there. */
function curve([a, b, c, d]: readonly [Point, Point, Point, Point], t: number): { at: Point; way: Point } {
  const s = 1 - t;
  const on = (k: 0 | 1) => s ** 3 * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t ** 3 * d[k];
  const to = (k: 0 | 1) => s * s * (b[k] - a[k]) + 2 * s * t * (c[k] - b[k]) + t * t * (d[k] - c[k]);
  return { at: [on(0), on(1)], way: [to(0), to(1)] };
}

/** Where it stops before it goes back, and on which side of the place. Null where it would have to turn on the spot, as at the far end of a row. */
export function turningAt({ left, right, gate }: Footprint, x: number): { side: number; x: number } | null {
  const first = x >= gate ? 1 : -1;
  for (const side of [first, -first]) {
    const at = Math.max(left + half, Math.min(right - half, x + side * beside));
    if ((at - x) * side >= 5.5 && (at - gate) * side >= 7) return { side, x: at };
  }
  return null;
}

/** Where a truck is on its way in, from 0 at the gate to 1 in its place. On its way out, it goes from 1 to 0. */
export function wayIn(foot: Footprint, bay: { x: number; z: number }, t: number): Pose {
  const stop = turningAt(foot, bay.x);
  if (t >= 1 || !stop) return { x: bay.x, z: bay.z, turn: -Math.PI / 2 };
  const { front, gate } = foot;
  // Between the noses of the others and the street
  const strip = Math.max(bay.z + half + 1, (bay.z + half + front) / 2);
  const [from, turning, end]: Point[] = [[gate, front + 3.5], [stop.x, strip], [bay.x, bay.z]] as const;
  if (t < forward) {
    const reach = Math.abs(turning![0] - gate) * 0.45;
    const { at, way } = curve([from!, [gate, strip], [stop.x - stop.side * reach, strip], turning!], soft(Math.max(0, t) / forward));
    return { x: at[0], z: at[1], turn: Math.hypot(...way) < 1e-6 ? Math.PI / 2 : Math.atan2(-way[1], way[0]) };
  }
  const { at, way } = curve([turning!, [bay.x, strip], [bay.x, strip], end!], soft((t - forward) / (1 - forward)));
  return { x: at[0], z: at[1], turn: Math.atan2(way[1], -way[0]) };
}
