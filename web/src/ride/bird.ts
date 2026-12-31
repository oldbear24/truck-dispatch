import type { Eye } from './camera';

// The view from above: it stands still over the land, and one turns it around the truck with a finger or the mouse.

/** The direction from the truck to the camera, how steeply it looks down, both in radians, and how far away it is, in metres. */
export interface Bird { turn: number; tilt: number; far: number }

const [lowest, highest, nearest] = [0.2, 1.35, 26];
const lens = 40;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** The land is loaded this far around the truck, so nobody goes further away than a part of it. */
const farthest = (reach: number) => Math.min(250, reach * 0.52);

/** It begins behind the truck, which drives along `dx` and `dz`, and a little beside it. */
export const birdBehind = (dx: number, dz: number, aspect: number): Bird => ({ turn: Math.atan2(-dz, -dx) + 0.45, tilt: 0.5, far: aspect < 1 ? 105 : 85 });

/** After a finger has moved this many pixels, and with this many times the distance. */
export const turned = ({ turn, tilt, far }: Bird, right: number, down: number, times: number, reach: number): Bird =>
  ({ turn: turn + right * 0.0055, tilt: clamp(tilt + down * 0.0045, lowest, highest), far: clamp(far * times, nearest, farthest(reach)) });

/** Metres from the truck to the camera, to the east, up and to the south. */
export function awayBy({ turn, tilt, far }: Bird): [x: number, y: number, z: number] {
  const flat = Math.cos(tilt) * far;
  return [Math.cos(turn) * flat, Math.sin(tilt) * far + 1.5, Math.sin(turn) * flat];
}

/** Metres by which the camera has to be higher, so that it is not in the land and the truck is not behind it. `topAt` counts from the road at the truck. */
export function liftOver([x, y, z]: readonly [number, number, number], topAt: (x: number, z: number) => number, isHidden: boolean): number {
  let lift = Math.max(0, topAt(x, z) + 7 - y);
  // In a tunnel, one cannot see the truck anyway.
  if (!isHidden) for (let t = 0.12; t < 0.9; t += 0.11) lift = Math.max(lift, (topAt(x * (1 - t), z * (1 - t)) + 1.5 * (1 - t) - y - (1.2 - y) * t) / (1 - t));
  return Math.min(lift, 260);
}

/** What the camera sees of the land, for a place `x` and `z` and a height above the truck. The more steeply it looks down, the more lies beside it and behind it. */
export function eyeAbove(x: number, z: number, high: number, away: readonly [number, number, number], aspect: number): Eye {
  const flat = Math.hypot(away[0], away[2]) || 1;
  const up = (lens * Math.PI) / 360;
  const down = Math.atan2(high, flat) + up;
  const behind = down > Math.PI / 2 ? high * Math.tan(Math.min(1.2, down - Math.PI / 2)) : 0;
  const [dx, dz] = [-away[0] / flat, -away[2] / flat];
  return { x: x - dx * behind, z: z - dz * behind, dx, dz, half: Math.min(1.5, Math.atan((Math.tan(up) * aspect) / Math.max(0.05, Math.cos(Math.min(down, 1.5))))) };
}

/** The opening from top to bottom, in degrees. */
export const birdLens = lens;
