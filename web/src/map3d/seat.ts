import { type Matrix4, Vector3 } from 'three';
import { type CarrierKind, modelIn } from '../garage/carriers/look';

// From where somebody sees an own train, plane or boat who rides along: from outside, where one can go around it, or from inside at the window.

export interface Seat {
  /** Its number, or for one of others its name on the map, such as "rail-2.passenger-0-0-9". */
  id: number | string;
  kind: CarrierKind;
  /** The model, because every cab is somewhere else. */
  model?: string;
  place: 'inside' | 'outside';
  /** How far one has turned to the left, and how far up, in degrees. From inside it is the head, and from outside it is where one stands. */
  turn: number;
  tilt: number;
  /** From outside: how many times nearer than usual. */
  zoom: number;
}
export const firstSeat = (id: number | string, kind: CarrierKind, model?: string): Seat => ({ id, kind, ...(model && { model }), place: 'outside', turn: 0, tilt: 0, zoom: 1 });

/** The eyes in the cab, seen from the middle of the model: along it, up, and to the right. */
const eyes: Record<string, readonly [x: number, y: number, z: number]> = {
  rail_old: [-0.2, 3.2, 0.95], air_old: [6.3, 3.6, -0.4], river_old: [2.5, 4.2, 0],
  rail_0: [6.35, 3.12, 0.55], rail_1: [7.35, 3.16, 0.5], rail_2: [7.4, 3.26, 0.45],
  air_0: [2.75, 2.35, -0.3], air_1: [7.3, 3.1, -0.42], air_2: [13.2, 3.75, -0.5],
  river_0: [-14.3, 3.05, 0], river_1: [-30.4, 5.36, 0.2], river_2: [-43.7, 6.2, 0], sea_0: [-22.9, 10.9, 0.5], sea_1: [-43.3, 21.05, 0.3], sea_2: [47.6, 23.1, 0.4],
};
/** Where the eyes of whoever steers are in a model. */
export const eyesIn = (model: string): readonly [x: number, y: number, z: number] | undefined => eyes[model];
/** How far away one stands outside, how high over the middle one looks, and from where at first. */
const outside: Record<CarrierKind, { far: number; up: number; turn: number; tilt: number }> = {
  train: { far: 46, up: 3, turn: 28, tilt: 13 }, plane: { far: 48, up: 3, turn: 24, tilt: 12 }, boat: { far: 92, up: 4, turn: 30, tilt: 16 }, ship: { far: 170, up: 8, turn: 30, tilt: 14 },
};
export const limits = { inside: { turn: 150, tilt: [-35, 45] }, outside: { tilt: [-4, 80], zoom: [0.35, 4] } } as const;

export interface View { eye: Vector3; towards: Vector3; fov: number; near: number }

const turned = (v: Vector3, up: Vector3, degrees: number) => v.applyAxisAngle(up, (degrees * Math.PI) / 180);

/**
 * The view from a seat. `place` is the matrix of the model, `lift` the bridge of a boat with freight, and `groundAt` the land, so that nobody
 * stands below it.
 */
export function viewFrom(seat: Seat, place: Matrix4, lift: number, groundAt: (x: number, z: number) => number | null, side: 1 | -1 = 1): View {
  const ahead = new Vector3(1, 0, 0).transformDirection(place);
  const up = new Vector3(0, 1, 0).transformDirection(place);
  if (seat.place === 'inside') {
    const [x, y, z] = eyes[modelIn(seat.kind, seat.model)]!;
    const eye = new Vector3(x, y + lift, z).applyMatrix4(place);
    const right = new Vector3().crossVectors(ahead, up);
    // Who steers looks a little down at the way, and from a boat still a little more.
    const towards = turned(turned(ahead.clone(), right, seat.tilt - (seat.kind === 'boat' || seat.kind === 'ship' ? 5 : 3)), up, seat.turn);
    return { eye, towards, fov: 58, near: 0.35 };
  }
  const { far, up: over, turn, tilt } = outside[seat.kind];
  const middle = new Vector3().setFromMatrixPosition(place).add(new Vector3(0, over, 0));
  const [a, b] = [((seat.turn + turn * side) * Math.PI) / 180, (Math.max(limits.outside.tilt[0], Math.min(limits.outside.tilt[1], seat.tilt + tilt)) * Math.PI) / 180];
  const flat = new Vector3(ahead.x, 0, ahead.z).normalize();
  const right = new Vector3(-flat.z, 0, flat.x);
  const back = flat.multiplyScalar(-Math.cos(a)).add(right.multiplyScalar(Math.sin(a))).multiplyScalar(Math.cos(b));
  const eye = middle.clone().add(back.add(new Vector3(0, Math.sin(b), 0)).multiplyScalar(far / seat.zoom));
  const ground = groundAt(eye.x, eye.z);
  if (ground !== null) eye.y = Math.max(eye.y, ground + 1.8);
  return { eye, towards: middle.sub(eye).normalize(), fov: 42, near: 0.8 };
}

/** On which side one stands at first: not where the cranes are. `cranes` is the middle of a terminal or a quay near by. */
export function freeSide(seat: Seat, place: Matrix4, cranes: { x: number; z: number } | null): 1 | -1 {
  if (!cranes) return 1;
  const [far, other] = ([1, -1] as const).map((side) => { const { eye } = viewFrom({ ...seat, place: 'outside', turn: 0 }, place, 0, () => null, side); return Math.hypot(eye.x - cranes.x, eye.z - cranes.z); }) as [number, number];
  return far >= other ? 1 : -1;
}

/** Goes softly to a new value, always equally quick, no matter how many pictures a second there are. */
export const soften = (from: number, to: number, seconds: number, pace: number): number => from + (to - from) * (1 - Math.exp(-seconds * pace));

/** Takes the small jerks out of the way of a carrier: rails in the map have corners, and land has steps. */
export class Ride {
  private last: { turn: number; y: number; up: number; lean: number } | null = null;
  /** `turn`, `up` and `lean` are the angles of the model around Y, Z and X. */
  smooth(pose: { turn: number; y: number; up: number; lean: number }, seconds: number): { turn: number; y: number; up: number; lean: number } {
    const { last } = this;
    if (!last || Math.abs(pose.y - last.y) > 25) return this.last = { ...pose };
    const way = Math.atan2(Math.sin(pose.turn - last.turn), Math.cos(pose.turn - last.turn));
    // After a stop, it can look the other way at once.
    if (Math.abs(way) > 1) return this.last = { ...pose };
    return this.last = { turn: last.turn + way * (1 - Math.exp(-seconds * 5)), y: soften(last.y, pose.y, seconds, 6), up: soften(last.up, pose.up, seconds, 3), lean: soften(last.lean, pose.lean, seconds, 4) };
  }
}
