import { type Place, yard } from '../plan';
import { bogie } from '../models/trailer';
import { drive, steer } from '../models/tractor';

// The ways of trucks between the street and their places. All wheels follow one line on the ground, like a train on
// rails, so that a trailer bends behind its tractor and still ends up straight in its place.

/** A piece of a way: straight ahead, or a bend to the left or, with a negative angle, to the right. */
type Piece = { ahead: number } | { bend: number; radius: number };

interface Pose { x: number; z: number; turn: number }

export interface Way {
  length: number;
  /** The pose after some metres. Before the start and after the end the line goes on straight. */
  at: (metres: number) => Pose;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const lengthOf = (piece: Piece) => ('ahead' in piece ? piece.ahead : radians(Math.abs(piece.bend)) * piece.radius);

function after({ x, z, turn }: Pose, piece: Piece, metres: number): Pose {
  if ('ahead' in piece) return { x: x + Math.cos(radians(turn)) * metres, z: z - Math.sin(radians(turn)) * metres, turn };
  const side = Math.sign(piece.bend);
  const [from, to] = [radians(turn), radians(turn) + (side * metres) / piece.radius];
  const reach = side * piece.radius;
  return { x: x + (Math.sin(to) - Math.sin(from)) * reach, z: z + (Math.cos(to) - Math.cos(from)) * reach, turn: (to * 180) / Math.PI };
}

export function way(start: Pose, pieces: Piece[]): Way {
  const starts = [start];
  for (const piece of pieces) starts.push(after(starts.at(-1)!, piece, lengthOf(piece)));
  const length = pieces.reduce((sum, piece) => sum + lengthOf(piece), 0);
  return {
    length,
    at: (metres) => {
      if (metres <= 0) return after(start, { ahead: 0 }, metres);
      let left = metres;
      for (const [i, piece] of pieces.entries()) {
        if (left <= lengthOf(piece)) return after(starts[i]!, piece, left);
        left -= lengthOf(piece);
      }
      return after(starts.at(-1)!, { ahead: 0 }, left);
    },
  };
}

/** Where both parts of a truck stand when its driven axle is at some point of a way. */
export function poseOn({ at }: Way, metres: number): { tractor: Place; trailer: Place } {
  const [back, plate, front] = [at(metres + bogie - drive), at(metres), at(metres + steer - drive)];
  return { tractor: facing(plate, front, plate), trailer: facing(back, plate, plate) };
}

/** A part of a truck that looks from one point to another, with its driven axle at `plate`. */
function facing(from: Pose, to: Pose, plate: Pose): Place {
  const angle = Math.atan2(from.z - to.z, to.x - from.x);
  return { x: plate.x - Math.cos(angle) * drive, z: plate.z + Math.sin(angle) * drive, turn: (angle * 180) / Math.PI };
}

/** The driven axle of a truck in its place. */
const axleIn = ({ x, z }: Place): Pose => ({ x, z: z + drive, turn: -90 });

const gate = 4; // where the line crosses the gate
const seen = 58; // how far away trucks appear and disappear in the street
const corner = 8;
const { near } = yard.street;

/** From the street through the gate, and in a wide bend into a place. */
export function wayIn(place: Place): Way {
  const radius = (gate - place.x) / 2;
  return way({ x: seen, z: near, turn: 180 }, [
    { ahead: seen - gate - corner }, { bend: -90, radius: corner }, { ahead: near - corner }, { bend: 180, radius }, { ahead: axleIn(place).z },
  ]);
}

/** Out of a place: first backwards into the yard, then forwards into the street. */
export function wayOut(place: Place): { back: Way; out: Way } {
  const start = { ...axleIn(place), z: -9 };
  const radius = Math.min(7, (gate - place.x) / 2);
  return {
    back: way(start, [{ ahead: axleIn(place).z - start.z }]),
    out: way(start, [
      { bend: 90, radius }, { ahead: gate - place.x - 2 * radius }, { bend: -90, radius },
      { ahead: near - corner - (start.z + 2 * radius) }, { bend: -90, radius: corner }, { ahead: seen + gate - corner },
    ]),
  };
}

const slowly = (t: number) => t * t * (3 - 2 * t);
export const secondsIn = 11;
const secondsBack = 4.5;
export const secondsOut = secondsBack + 10;

/** A truck on its way home, some seconds after it appeared. */
export function comingHome(place: Place, seconds: number) {
  const line = wayIn(place);
  const left = 1 - Math.min(1, seconds / secondsIn);
  return poseOn(line, line.length * (1 - left ** 1.8));
}

/** A truck that leaves, some seconds after its start. */
export function leavingHome(place: Place, seconds: number) {
  const { back, out } = wayOut(place);
  if (seconds < secondsBack) return poseOn(back, back.length * (1 - slowly(seconds / secondsBack)));
  return poseOn(out, out.length * Math.min(1, (seconds - secondsBack) / (secondsOut - secondsBack)) ** 1.8);
}
