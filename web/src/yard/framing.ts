import { type Kind, type Measures, type Place, plans, plotSize, sizes, yard, type YardPlan } from './plan';

// The camera as plain numbers, so that vehicles can be found on the screen without three.js.

/** A part of the screen in pixels from the top left corner of the yard. */
export interface Free { left: number; top: number; right: number; bottom: number }
export interface Size { width: number; height: number }
export type Spot = [x: number, y: number];
export type Vec = [x: number, y: number, z: number];

export interface Frame {
  /** Direction of the camera: degrees around the yard, and above the ground. */
  around: number;
  above: number;
  /** Metres from the yard. */
  distance: number;
  /** The point that the camera looks at. */
  target: Vec;
  /** Moves the picture on the screen, in pixels, so that the yard is in the free part. */
  shift: Spot;
}

/** How far the player has turned the view, in degrees. */
export interface Turn { around: number; above: number }

/** The opening of the camera from top to bottom, in degrees. */
export const lens = 32;
/** The point that the camera looks at. It is a little nearer to the street than the middle of the yard. */
export const targetOf = ({ left, back, middle }: YardPlan): Vec => middle ?? [(left + yard.right) / 2, 1.5, (back + yard.front) / 2 + 2.5];
/** The top of the trailers at the wall stays on the screen, however far the view is turned. */
const limit = { around: 24, down: -7, up: 8 };
const [nearest, farthest] = [20, 620];

/** What has to be in the free part: the corners of the wall, with the lamps behind it. */
const cornersOf = ({ left, back }: YardPlan, land: number): Vec[] => [[left - land, 0, yard.front], [yard.right, 0, yard.front], [left - land, 5, back], [yard.right, 5, back]];

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));
const radians = (degrees: number) => (degrees * Math.PI) / 180;

export const limitTurn = ({ around, above }: Turn): Turn => ({
  around: clamp(around, -limit.around, limit.around), above: clamp(above, limit.down, limit.up),
});

export const turned = (frame: Frame, turn: Turn): Frame => ({ ...frame, around: frame.around + turn.around, above: frame.above + turn.above });

/** Where the camera stands. */
export function cameraAt({ around, above, distance, target }: Frame): Vec {
  const [a, h] = [radians(around), radians(above)];
  return [target[0] + Math.cos(a) * Math.cos(h) * distance, target[1] + Math.sin(h) * distance, target[2] + Math.sin(a) * Math.cos(h) * distance];
}

/** The place of a point on the screen. */
export function project(frame: Frame, { width, height }: Size, [x, y, z]: Vec): Spot {
  const [a, h] = [radians(frame.around), radians(frame.above)];
  const at = cameraAt(frame);
  const [dx, dy, dz] = [x - at[0], y - at[1], z - at[2]];
  // The camera looks along `ahead`, and `right` and `up` are the axes of the screen.
  const ahead = [-Math.cos(a) * Math.cos(h), -Math.sin(h), -Math.sin(a) * Math.cos(h)] as const;
  const right = [Math.sin(a), 0, -Math.cos(a)] as const;
  const up = [-Math.cos(a) * Math.sin(h), Math.cos(h), -Math.sin(a) * Math.sin(h)] as const;
  const along = (axis: readonly [number, number, number]) => dx * axis[0] + dy * axis[1] + dz * axis[2];
  const scale = height / 2 / Math.tan(radians(lens / 2)) / along(ahead);
  return [width / 2 + frame.shift[0] + along(right) * scale, height / 2 + frame.shift[1] - along(up) * scale];
}

function boxOf(spots: Spot[]) {
  const [xs, ys] = [spots.map((s) => s[0]), spots.map((s) => s[1])];
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** Brings the whole yard into the free part of the screen, as large as it fits. `land` is how many metres beside it are shown, too. */
export const frameFor = (size: Size, free: Free, plan: YardPlan = plans.small, land = 0): Frame => fit(size, free, targetOf(plan), cornersOf(plan, land), 1);

/** The same for one plot with what stands on it, and with some of the yard around it. */
export const frameForPlot = (size: Size, free: Free, at: Place, high: number): Frame => frameAround(size, free, at, plotSize.width, plotSize.depth, high);

/** The same for anything else. */
export function frameAround(size: Size, free: Free, { x, z, turn }: Place, wide: number, deep: number, high: number): Frame {
  const [w, d] = turn ? [deep / 2, wide / 2] : [wide / 2, deep / 2];
  const corners = [-w, w].flatMap((dx) => [-d, d].flatMap((dz) => [0, high].map((y): Vec => [x + dx, y, z + dz])));
  return fit(size, free, [x, high * 0.35, z], corners, 0.74);
}

/** The same for the land of a line, which has other corners. */
export const frameForLand = (size: Size, free: Free, corners: [number, number, number][]): Frame => {
  const [xs, zs] = [corners.map((c) => c[0]), corners.map((c) => c[2])];
  return fit(size, free, [(Math.min(...xs) + Math.max(...xs)) / 2, 1.5, (Math.min(...zs) + Math.max(...zs)) / 2 + 2], corners, 1);
};

/** From where one looks. Without it, the camera stands as for a yard. */
export interface From { around: number; above: number; /** The camera never comes nearer than this. In metres. */ nearest: number }

/** Brings some corners into the free part of the screen. `share` is how much of it they may fill. */
export function fit(size: Size, free: Free, target: Vec, corners: Vec[], share: number, from?: From): Frame {
  const [width, height] = [free.right - free.left, free.bottom - free.top];
  // On a narrow screen the camera looks along the yard, which is wider than deep.
  const narrow = clamp((1.5 - width / height) / 0.9, 0, 1);
  const frame: Frame = { around: from?.around ?? 116 + narrow * 34, above: from?.above ?? 33 + narrow * 7, distance: farthest, target, shift: [0, 0] };
  let [low, high] = [from?.nearest ?? nearest, farthest];
  for (let i = 0; i < 20; i++) {
    const distance = (low + high) / 2;
    const box = boxOf(corners.map((c) => project({ ...frame, distance }, size, c)));
    if (box.right - box.left <= width * 0.96 * share && box.bottom - box.top <= height * 0.86 * share) high = distance;
    else low = distance;
  }
  frame.distance = high;
  const box = boxOf(corners.map((c) => project(frame, size, c)));
  frame.shift = [(free.left + free.right - box.left - box.right) / 2, (free.top + free.bottom - box.top - box.bottom) / 2];
  return frame;
}

/** A frame on the way from one to another. The distance changes in even steps for the eye. */
export function between(a: Frame, b: Frame, t: number): Frame {
  const mix = (from: number, to: number) => from + (to - from) * t;
  return {
    around: mix(a.around, b.around), above: mix(a.above, b.above), distance: a.distance * (b.distance / a.distance) ** t,
    target: a.target.map((v, i) => mix(v, b.target[i]!)) as Vec, shift: [mix(a.shift[0], b.shift[0]), mix(a.shift[1], b.shift[1])],
  };
}

/** Higher for places that are closer to the camera. What stands there hides the others, so it also gets the click. */
export function nearness(frame: Frame, { x, z }: Place): number {
  const [cx, , cz] = cameraAt(frame);
  return Math.max(0, Math.round(900 - Math.hypot(cx - x, cz - z)));
}

export interface Outline { outline: Spot[]; name: Spot }

/** The outline of a parked vehicle on the screen, and the point above it for its name, which can be moved aside by some metres. */
export function vehicleOutline(frame: Frame, size: Size, place: Place & { kind: Kind }, measures: Measures = sizes[place.kind], aside = 0): Outline {
  return outlineOf(frame, size, place, measures, aside);
}

/** The same for a plot, with what stands on it. */
export const plotOutline = (frame: Frame, size: Size, place: Place, high: number): Outline =>
  outlineOf(frame, size, place, { x: plotSize.width / 2, y: high, z: plotSize.depth / 2 }, 0);

function outlineOf(frame: Frame, size: Size, { x, z, turn }: Place, measures: Measures, aside: number): Outline {
  const [cos, sin] = [Math.cos(radians(turn)), Math.sin(radians(turn))];
  const { x: long, y: high, z: wide, ahead = 0 } = measures;
  const spots = [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [0, high].map((y) => {
    const [along, across] = [ahead + a * long, b * wide];
    return project(frame, size, [x + along * cos + across * sin, y, z - along * sin + across * cos]);
  })));
  return { outline: around(spots), name: project(frame, size, [x + aside + ahead * cos, high, z - ahead * sin]) };
}

/** A square around the dog in his bed. It is large enough for a finger, also when he is small on the screen. */
export function dogOutline(frame: Frame, size: Size, { x, z }: Place): Outline {
  const [cx, cy] = project(frame, size, [x, 0.4, z]);
  const half = Math.max(18, Math.abs(cy - project(frame, size, [x, 1.6, z])[1]));
  return { outline: [[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half]], name: [cx, cy - half] };
}

/** Where the sign is that counts those without a place: on the pavement in front of their first row, or beside the trailers where it hides none. */
export function signSpot(frame: Frame, size: Size, kind: Kind, { rows }: YardPlan = plans.small): Spot {
  const { x, z } = rows.find((row) => row.kind === kind)!;
  return project(frame, size, kind !== 'trailer' ? [x - 1, 0, yard.front + 1.6] : x > 0 ? [x - 19.2, 0, z - 7.2] : [x, 0, z + 7.8]);
}

/** The smallest outline without dents around some points. */
function around(spots: Spot[]): Spot[] {
  const sorted = spots.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Spot[]) => {
    const line: Spot[] = [];
    for (const p of list) {
      while (line.length > 1) {
        const [a, b] = [line.at(-2)!, line.at(-1)!];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        line.pop();
      }
      line.push(p);
    }
    return line.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}
