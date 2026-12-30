import type { Vec } from '../models/kit';

/** Where the camera looks from: degrees around the vehicle and above the floor, and how close it is. */
export interface Look {
  /** 0 is straight from the front, 90 from the right side, 180 from behind. */
  around: number;
  above: number;
  /** 1 shows the whole vehicle, 2 is twice as large. */
  zoom: number;
}

export interface Box { min: Vec; max: Vec }
/** A look at one place of a vehicle. */
export interface Aim extends Look {
  /** From 0 to 1 along, above and across the box around the vehicle: [1, 0, 0.5] is below the middle of the front. */
  at: Vec;
}
export interface Size { width: number; height: number }

/** Height of the picture in degrees. The glow of the lamps is made for this lens. */
export const lens = 28;
export const start: Look = { around: 38, above: 13, zoom: 1 };
const limits = { above: [2, 62], zoom: [1, 4] } as const;
const clamp = (v: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, v));

/** Keeps the camera above the floor and near the vehicle. */
export const limitLook = ({ around, above, zoom }: Look): Look => ({
  around: ((((around + 180) % 360) + 360) % 360) - 180, above: clamp(above, limits.above), zoom: clamp(zoom, limits.zoom),
});

export const spotIn = ({ min, max }: Box, at: Vec): Vec => at.map((v, i) => min[i]! + (max[i]! - min[i]!) * v) as Vec;
const middleOf = ({ min, max }: Box): Vec => [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The directions of a camera that looks at the middle: towards the camera, to the right and up. */
function axes({ around, above }: Look): { out: Vec; right: Vec; up: Vec } {
  const [a, h] = [(around * Math.PI) / 180, (above * Math.PI) / 180];
  return {
    out: [Math.cos(h) * Math.cos(a), Math.sin(h), Math.cos(h) * Math.sin(a)],
    right: [Math.sin(a), 0, -Math.cos(a)],
    up: [-Math.sin(h) * Math.cos(a), Math.cos(h), -Math.sin(h) * Math.sin(a)],
  };
}

/** How far away the camera has to be so that a box fills a picture of this shape, but not more. */
export function distanceFor(look: Look, box: Box, aspect: number): number {
  const { out, right, up } = axes(look);
  const middle = middleOf(box);
  const tan = Math.tan((lens / 2) * (Math.PI / 180));
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    const corner = [0, 1, 2].map((axis) => ((i >> axis) & 1 ? box.max : box.min)[axis]! - middle[axis]!) as Vec;
    const near = dot(corner, out);
    distance = Math.max(distance, near + Math.abs(dot(corner, right)) / (tan * aspect), near + Math.abs(dot(corner, up)) / tan);
  }
  return distance;
}

/** Room around the vehicle. There is less when it stands slanted, because it does not fill the corners of its box then. */
const margin = ({ around }: Look) => 1.04 - 0.1 * Math.abs(Math.sin((around * Math.PI) / 90));

/** Where the camera is and what it looks at. When it comes closer, it looks at `focus`, if there is one. */
export function cameraFor(look: Look, box: Box, aspect: number, focus?: Vec | null): { at: Vec; target: Vec; distance: number } {
  const { out } = axes(look);
  const distance = (distanceFor(look, box, aspect) * margin(look)) / look.zoom;
  const middle = middleOf(box);
  const part = focus ? Math.min(1, (look.zoom - 1) / 0.6) : 0;
  const target = middle.map((v, i) => v + ((focus?.[i] ?? v) - v) * part) as Vec;
  return { at: target.map((v, i) => v + out[i]! * distance) as Vec, target, distance };
}

/** The shortest way for a turn, in degrees. */
export const turnTo = (from: number, to: number) => from + (((((to - from + 180) % 360) + 360) % 360) - 180);

/** A look from the side on which a part is, close to where the camera is already. */
export function lookAtPart(look: Look, part: Vec, box: Box): Look {
  const middle = middleOf(box);
  const isSide = Math.abs(part[2]) > 0.3;
  if (!isSide) return look;
  const side = part[2] > 0 ? 1 : -1;
  // Degrees between the camera and a straight look at the side of the part
  const off = turnTo(0, look.around - side * 90);
  if (Math.abs(off) < 62) return look;
  const isFront = part[0] >= middle[0];
  return { ...look, around: side * (isFront ? 48 : 118) };
}

/** Where a spot is in a picture of this size, in pixels, and how far away it is. */
export function project(spot: Vec, look: Look, box: Box, { width, height }: Size, focus?: Vec | null): [x: number, y: number, depth: number] {
  const { at } = cameraFor(look, box, width / height, focus);
  const { out, right, up } = axes(look);
  const way = spot.map((v, i) => v - at[i]!) as Vec;
  const depth = -dot(way, out);
  const scale = height / 2 / (Math.tan((lens / 2) * (Math.PI / 180)) * depth);
  return [width / 2 + dot(way, right) * scale, height / 2 - dot(way, up) * scale, depth];
}

/** The lens of an old phone, in degrees from the lower to the upper edge of a picture. */
export const phoneLens = 40;

/** Where the camera stands, and what it looks at. The vehicle fills the picture, and is never cut off by much. */
export function standFor({ around, eye, back = 1 }: { around: number; eye: number; /** So many times as far away as needed. */ back?: number }, { min, max }: Box, aspect: number): { at: Vec; target: Vec; middle: Vec } {
  const a = (around * Math.PI) / 180;
  const middle: Vec = [(min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2];
  const [long, wide, high] = [max[0] - min[0], max[2] - min[2], max[1]];
  const tan = Math.tan((phoneLens / 2) * (Math.PI / 180));
  // Its width as one sees it from here, and how much nearer its front corner is
  const seen = Math.abs(Math.sin(a)) * long + Math.abs(Math.cos(a)) * wide;
  const nearer = (Math.abs(Math.cos(a)) * long + Math.abs(Math.sin(a)) * wide) / 2;
  const distance = back * Math.max((seen / 2 / (tan * aspect)) * 1.14 + nearer * 0.72, (high / 2 / tan) * 1.14 + nearer);
  return { at: [middle[0] + Math.cos(a) * distance, eye, middle[2] + Math.sin(a) * distance], target: [middle[0], high * 0.52, middle[2]], middle };
}
