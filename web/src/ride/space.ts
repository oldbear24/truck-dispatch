import { type Look, moved, placeOf, type Pose, poseAt, poseFor, poseOverHelp } from './camera';
import type { Stop } from './course';
import type { Ends } from './helper';
import { type Path, spotAt, step } from './path';
import type { Thing } from './pieces';
import { type Layout, slip } from './stand';

// The place that a stop needs for itself: its asphalt, its workshop, and the free view from the camera to the truck. No house, hall or
// tree of the landscape stands there. Everything is in plain metres on the screen.

export type Spot = readonly [x: number, z: number];
/** The corners of a shape without dents, one after the other. */
type Shape = readonly Spot[];

/** Asphalt beside the road: how far its edge is from the lane at a place, with a slip road at both ends. */
export const slipOf = ({ width }: NonNullable<Layout['pad']>): number => (width > 12 ? slip : 14);
export function edgeOf(pad: NonNullable<Layout['pad']>, right: number, ahead: number): number {
  const long = slipOf(pad);
  const t = Math.max(0, Math.min(1, ahead < 0 ? (ahead - pad.from + long) / long : (pad.to + long - ahead) / long));
  return right - 0.05 + (pad.width - right) * t * t * (3 - 2 * t);
}

/** A place in metres along the road and to the right of the lane, with all bends of the road. */
export function besideRoad(path: Path, at: number, ahead: number, side: number): { x: number; z: number; turn: number } {
  const { x, z, dx, dz } = spotAt(path, at + ahead / step);
  return { x: x - dz * side, z: z + dx * side, turn: Math.atan2(-dz, dx) };
}

/** The same around a stop. Beside a workshop, the metres do not bend with the road, because a building and its mechanic belong to the truck. */
export function besideStop(path: Path, { at, layout: { fitter } }: Pick<Stop, 'at' | 'layout'>, ahead: number, side: number): { x: number; z: number; turn: number } {
  if (!fitter) return besideRoad(path, at, ahead, side);
  const [from, to] = [besideRoad(path, at, 0, fitter.side), besideRoad(path, at, 3.5, fitter.side)];
  const long = Math.hypot(to.x - from.x, to.z - from.z) || 1;
  const [dx, dz, across] = [(to.x - from.x) / long, (to.z - from.z) / long, side - fitter.side];
  return { x: from.x + dx * ahead - dz * across, z: from.z + dz * ahead + dx * across, turn: Math.atan2(-dz, dx) };
}

/** The smallest shape around some points. */
function around(points: readonly Spot[]): Shape {
  const sorted = [...points].sort(([a, b], [c, d]) => a - c || b - d);
  const half = (list: readonly Spot[]) => {
    const line: Spot[] = [];
    for (const p of list) {
      while (line.length > 1 && isLeft(line.at(-2)!, line.at(-1)!, p) <= 0) line.pop();
      line.push(p);
    }
    return line.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}
const isLeft = ([ax, az]: Spot, [bx, bz]: Spot, [cx, cz]: Spot) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);

/** Whether two shapes touch: they do not if there is a line between them, along an edge of one of them. */
function touch(a: Shape, b: Shape): boolean {
  for (const shape of [a, b]) for (let i = 0; i < shape.length; i++) {
    const [[x, z], [nx, nz]] = [shape[i]!, shape[(i + 1) % shape.length]!];
    const [ox, oz] = [nz - z, x - nx];
    const reach = (points: Shape) => { const all = points.map(([px, pz]) => px * ox + pz * oz); return [Math.min(...all), Math.max(...all)] as const; };
    const [[low, high], [from, to]] = [reach(a), reach(b)];
    if (high < from || to < low) return false;
  }
  return true;
}

/** Most things are as large as their numbers say. These have a size of their own, from their origin to all four sides. */
const sizes: Partial<Record<Thing, readonly [back: number, front: number, left: number, right: number]>> = { silo: [-10, 11.5, -5.5, 4.5], crane: [-7, 7, -7.5, 7.5], containers: [-6.1, 6.1, -3.9, 3.9], winding: [-25.5, 16, -7.5, 7.5] };

/** The ground on which something stands. */
export function footOf(thing: Thing, x: number, z: number, turn: number, wide: number, deep: number): Shape {
  const [back, front, left, right] = sizes[thing] ?? [-wide / 2, wide / 2, -deep / 2, deep / 2];
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  return ([[back, left], [front, left], [front, right], [back, right]] as const).map(([u, v]) => [x + cos * u + sin * v, z - sin * u + cos * v]);
}

export class Space {
  private readonly shapes: { shape: Shape; x: number; z: number; reach: number }[];

  constructor(shapes: readonly Shape[]) {
    this.shapes = shapes.map((shape) => {
      const [x, z] = [0, 1].map((k) => shape.reduce((sum, p) => sum + p[k]!, 0) / shape.length) as [number, number];
      return { shape, x, z, reach: Math.max(...shape.map(([px, pz]) => Math.hypot(px - x, pz - z))) };
    });
  }

  /** Whether something of the landscape would be in the way. */
  isTouchedBy(thing: Thing, x: number, z: number, turn: number, wide: number, deep: number): boolean {
    const far = sizes[thing] ? 27 : Math.hypot(wide, deep) / 2;
    let foot: Shape | undefined;
    return this.shapes.some((s) => Math.hypot(s.x - x, s.z - z) < s.reach + far && touch(s.shape, (foot ??= footOf(thing, x, z, turn, wide, deep))));
  }

  has(x: number, z: number): boolean {
    return this.isTouchedBy('post', x, z, 0, 0.1, 0.1);
  }
}

/** Metres that stay free around the asphalt. */
const free = 2;
/** The camera moves this far to and fro along the road, and needs some air around it. */
const sways = 5.5;

/** Everything that a stop needs. `right` is the edge of the road, and `ends` are those of the vehicle. */
export function spaceOf(path: Path, stop: Pick<Stop, 'at' | 'layout' | 'isSudden'>, right: number, [front, back]: Ends): Space {
  const { at, layout: { pad, props, look, aside } } = stop;
  const spot = (ahead: number, side: number): Spot => { const { x, z } = besideRoad(path, at, ahead, side); return [x, z]; };
  const shapes: Shape[] = [];
  if (pad) {
    const [from, to] = [pad.from - slipOf(pad), pad.to + slipOf(pad)];
    for (let a = from; a < to; a += 6) {
      const b = Math.min(to, a + 6);
      shapes.push(around([spot(a, right - 0.3), spot(a, edgeOf(pad, right, a) + free), spot(b, edgeOf(pad, right, b) + free), spot(b, right - 0.3)]));
    }
  }
  for (const { prop, ahead, side } of props) if (prop.startsWith('workshop')) {
    shapes.push(around([[-8, -7], [-8, 7], [8, -7], [8, 7]].map(([a, b]): Spot => { const { x, z } = besideStop(path, stop, ahead + a!, side + b!); return [x, z]; })));
  }
  // Nobody knew of a sudden stop, so what is in the view stays. It would vanish while one looks at it.
  if (!stop.isSudden) {
    // At the same place, a truck can be loaded after a rest or a service. The view changes then, but the landscape does not.
    const views: Look[] = pad && pad.width > 12 ? ['around', 'ramp'] : [look];
    const truck = [front, back].flatMap((ahead) => [-1.4, 1.4].map((side) => spot(ahead, aside.side + side)));
    const seenFrom = (poses: Pose[]) => {
      const eyes = poses.flatMap((pose) => [-sways, sways].map((sway): Spot => { const [x, , z] = placeOf(path, at, moved(pose, aside.side, sway).from, () => 0); return [x, z]; }));
      shapes.push(around([...eyes, ...truck]));
    };
    // The camera of a narrow screen stands somewhere else.
    for (const one of views) seenFrom([2, 0.5].map((aspect) => poseAt(one, aspect)));
    seenFrom([2, 0.5].map((aspect) => (look === 'help' ? poseOverHelp(aspect) : poseFor('behind', aspect))));
  }
  return new Space(shapes);
}
