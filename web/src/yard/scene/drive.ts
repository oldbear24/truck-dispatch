import { middleOfTruck, type Mover, type Place, yard, type YardPlan } from '../plan';

// The ways of vehicles between the street and their places. All wheels follow one line on the ground, like a train on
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

/** Where a part of a vehicle is. A van hops, and then it is a little above the ground and nods. */
export interface PartPlace extends Place { above?: number; nod?: number }

/**
 * Where the axles are, along the vehicle. Only trucks have a trailer, and the bogie is the middle of its three axles. The models
 * of a kind differ by a few centimetres, which nobody sees from up here.
 */
const axles: Record<Mover, { drive: number; steer: number; bogie?: number }> = {
  truck: { drive: middleOfTruck, steer: 3.36 + middleOfTruck, bogie: -5 + middleOfTruck }, van: { drive: -1.4, steer: 1.45 },
};

/** Where the parts of a vehicle stand when its driven axle is at some point of a way: the front, and the trailer of a truck. */
function poseOn(kind: Mover, { at }: Way, metres: number): PartPlace[] {
  const { drive: own, steer: before, bogie: behind } = axles[kind];
  const [plate, front] = [at(metres), at(metres + before - own)];
  const main = facing(plate, front, plate, own);
  return behind === undefined ? [main] : [main, facing(at(metres + behind - own), plate, plate, own)];
}

/** A part that looks from one point to another, with the driven axle of the vehicle at `plate`. */
function facing(from: Pose, to: Pose, plate: Pose, own: number): Place {
  const angle = Math.atan2(from.z - to.z, to.x - from.x);
  return { x: plate.x - Math.cos(angle) * own, z: plate.z + Math.sin(angle) * own, turn: (angle * 180) / Math.PI };
}

/** Flea jumps over every bump, more when she is fast. She stands still at both ends of a way. */
function hop(part: PartPlace, metres: number, length: number): PartPlace {
  const calm = Math.min(1, metres / 6, (length - metres) / 6);
  const wave = Math.sin(metres * 0.8) + 0.5 * Math.sin(metres * 1.9);
  return { ...part, above: calm * (0.03 + 0.09 * Math.max(0, wave)), nod: 1.5 * calm * Math.cos(metres * 0.8) };
}

const gate = 4; // where the line crosses the gate
const seen = 58; // how far away vehicles appear and disappear in the street
const corner = 8;
const { near } = yard.street;

/** The driven axle of a vehicle in its place. */
const axleIn = (kind: Mover, { x, z }: Place): Pose => ({ x, z: z + axles[kind].drive, turn: -90 });

/**
 * How a vehicle turns behind its row, all measured from the middle of its place: where it leaves the lane from the gate and in how wide
 * a bend, and how far back it goes before it can turn to the gate, and in how wide a bend then. Vans turn sooner, in front of the trailers.
 */
const turns: Record<Mover, { in: number; wide: number; out: number; narrow: number }> = {
  truck: { in: 7.7, wide: 8.5, out: 14, narrow: 5.5 }, van: { in: 6.2, wide: 4, out: 10.9, narrow: 5 },
};

/** From the street through the gate, and in a wide bend into a place on the left or on the right of it. */
function wayIn(kind: Mover, place: Place): Way {
  const [side, across] = [Math.sign(gate - place.x), Math.abs(gate - place.x)];
  const radius = Math.min(turns[kind].wide, across / 2);
  const from = place.z - turns[kind].in;
  return way({ x: seen, z: near, turn: 180 }, [
    { ahead: seen - gate - corner }, { bend: -90, radius: corner }, { ahead: near - corner - from },
    { bend: side * 90, radius }, { ahead: across - 2 * radius }, { bend: side * 90, radius }, { ahead: axleIn(kind, place).z - from },
  ]);
}

/** Out of a place: first backwards into the yard, then forwards into the street. */
function wayOut(kind: Mover, place: Place): { back: Way; out: Way } {
  const start = { ...axleIn(kind, place), z: place.z - turns[kind].out };
  const [side, across] = [Math.sign(gate - place.x), Math.abs(gate - place.x)];
  const radius = Math.min(turns[kind].narrow, across / 2);
  return {
    back: way(start, [{ ahead: axleIn(kind, place).z - start.z }]),
    out: way(start, [
      { bend: side * 90, radius }, { ahead: across - 2 * radius }, { bend: side * -90, radius },
      { ahead: near - corner - (start.z + 2 * radius) }, { bend: -90, radius: corner }, { ahead: seen + gate - corner },
    ]),
  };
}

const slowly = (t: number) => t * t * (3 - 2 * t);
const secondsIn: Record<Mover, number> = { truck: 11, van: 8.5 };
const secondsBack: Record<Mover, number> = { truck: 4.5, van: 2.6 };
const secondsOut: Record<Mover, number> = { truck: 14.5, van: 10.5 };
/** Metres that take this long. To a place farther away it takes longer, but the vehicle is also faster. */
const usual = 105;
const longer = (metres: number) => Math.max(1, metres / usual) ** 0.75;

function along(kind: Mover, line: Way, share: number): PartPlace[] {
  const metres = line.length * share;
  const parts = poseOn(kind, line, metres);
  return kind === 'van' ? parts.map((part) => hop(part, metres, line.length)) : parts;
}

/** Who drives to this place. No way leads to those for trailers. */
export const moverAt = ({ parking }: YardPlan, place: number) => parking[place]!.kind as Mover;

/** A drive to a place or away from it. */
export interface Drive { seconds: number; /** The parts of the vehicle, some seconds after the start. */ at: (seconds: number) => PartPlace[] }

/** From the street to a place. */
export function comingHome(plan: YardPlan, place: number): Drive {
  const kind = moverAt(plan, place);
  const line = wayIn(kind, plan.parking[place]!);
  const all = secondsIn[kind] * longer(line.length);
  return { seconds: all, at: (seconds) => along(kind, line, 1 - (1 - Math.min(1, seconds / all)) ** 1.8) };
}

/** Out of a place and into the street. */
export function leavingHome(plan: YardPlan, place: number): Drive {
  const kind = moverAt(plan, place);
  const { back, out } = wayOut(kind, plan.parking[place]!);
  const reverse = secondsBack[kind];
  const forwards = (secondsOut[kind] - reverse) * longer(out.length);
  return {
    seconds: reverse + forwards,
    at: (seconds) => (seconds < reverse ? along(kind, back, 1 - slowly(seconds / reverse)) : along(kind, out, Math.min(1, (seconds - reverse) / forwards) ** 1.8)),
  };
}
