import { type Bed, beds, type Kind, type Place } from './plan';

// What the dog does, as plain numbers. He sleeps nearly always, because every movement needs new pictures.

export interface DogPose extends Place {
  /** From 0 for lying to 1 for standing. */
  up: number;
  /** From 0 for sleeping on his paws to 1 for looking around. */
  head: number;
  /** Turn of the head to the side, in degrees. */
  look: number;
  /** Turn of the tail to the side, in degrees. */
  tail: number;
  /** Metres that he has walked, which move his legs. Null while he stands. */
  walked: number | null;
}

/** Where he rests, and whether he sleeps. */
export interface Rest { bed: Bed; isAwake: boolean }

type Parking = Place & { kind: Kind };
export type Act =
  | { do: 'wake' }
  | { do: 'sleep' }
  /** The answer to a click. */
  | { do: 'wag' }
  /** To a vehicle that has just parked, and back. */
  | { do: 'greet'; at: Parking }
  | { do: 'move'; to: Bed };

interface Step { seconds: number; pose: (t: number) => DogPose }
export interface Script {
  steps: Step[];
  seconds: number;
  /** How he rests afterwards. */
  after: Rest;
  /** He leaves his bed, so no vehicle should start now. */
  isWalk: boolean;
}

type Point = readonly [x: number, z: number];
const speed = 4.2; // metres per second, a happy trot
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
/** The shorter way from one direction to another. */
const between = (a: number, b: number, t: number) => a + ((((b - a) % 360) + 540) % 360 - 180) * t;

export const resting = ({ bed, isAwake }: Rest): DogPose => ({ ...beds[bed], up: 0, head: isAwake ? 1 : 0, look: 0, tail: 0, walked: null });

/** In front of the row he can walk past all vehicles. */
const front = 14.9;
/** In front of the kennel, where he turns around and goes in backwards. */
const door: Point = [beds.kennel.x, 12.9];

const entrance = (bed: Bed): Point => (bed === 'kennel' ? door : [beds.blanket.x, beds.blanket.z]);

/** Where he stops to greet a vehicle: beside its nose, so that he is seen from the side. */
export function greetingAt({ kind, x }: Parking): Place {
  return kind === 'truck' ? { x: x + 1, z: front, turn: 180 } : { x: x - 0.9, z: 14.3, turn: 0 };
}

/** He greets only those that park near the gate. The others are too far away for his short legs. */
export const isNear = ({ x, z }: Place) => x > -32 && z > 0;

/** The corners of his way from a bed to a vehicle. */
function wayTo(bed: Bed, place: Parking): Point[] {
  const { x, z } = greetingAt(place);
  if (place.kind === 'van') return [entrance(bed), [2.4, 13.2], [10, 13.2], [x - 1.2, z], [x, z]];
  return [entrance(bed), [-3.4, front - 0.3], [-5, front], [x, z]];
}

/** Walks along some corners. He looks a bit ahead, which makes the corners round. */
function walk(points: Point[], from: number): { steps: Step[]; turn: number } {
  const starts = [0];
  points.slice(1).forEach(([x, z], i) => starts.push(starts[i]! + Math.hypot(x - points[i]![0], z - points[i]![1])));
  const length = starts.at(-1)!;
  const at = (metres: number): Point => {
    const i = Math.max(1, starts.findIndex((s) => s >= Math.min(metres, length)));
    const [a, b] = [points[i - 1]!, points[i]!];
    const t = (metres - starts[i - 1]!) / (starts[i]! - starts[i - 1]!);
    return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
  };
  const pose = (metres: number): DogPose => {
    const [[x, z], [ax, az], [bx, bz]] = [at(metres), at(metres - 0.3), at(metres + 0.5)];
    return { x, z, turn: (Math.atan2(az - bz, bx - ax) * 180) / Math.PI, up: 1, head: 1, look: 0, tail: 14 * Math.sin(metres * 4), walked: metres };
  };
  const [first, last] = [pose(0), pose(length)];
  return {
    steps: [
      { seconds: 0.3, pose: (t) => ({ ...first, turn: between(from, first.turn, ease(t)), tail: 0 }) },
      { seconds: length / speed, pose: (t) => pose(t * length) },
    ],
    turn: last.turn,
  };
}

const wagging = (pose: DogPose, seconds: number, look: number): Step => ({
  seconds, pose: (t) => ({ ...pose, look: look * Math.min(1, t * 6, (1 - t) * 6), tail: 38 * Math.sin(t * seconds * 15) * Math.min(1, (1 - t) * 4) }),
});
const change = (from: DogPose, to: DogPose, seconds: number): Step => ({
  seconds, pose: (t) => {
    const e = ease(t);
    return { ...to, x: mix(from.x, to.x, e), z: mix(from.z, to.z, e), turn: between(from.turn, to.turn, e), up: mix(from.up, to.up, e), head: mix(from.head, to.head, e) };
  },
});

/** Under the roof of the kennel he has to duck. */
const ducked = (bed: Bed): DogPose => ({ ...resting({ bed, isAwake: true }), up: 0.45, head: 0.25 });

/** Leaves a bed, walks along some corners and arrives there standing. */
function leave(rest: Rest, points: Point[]): { steps: Step[]; turn: number } {
  const lying = resting(rest);
  const standing: DogPose = { ...lying, up: 1, head: 1 };
  const [duck, out] = [ducked(rest.bed), { ...standing, x: door[0], z: door[1] }];
  const steps = rest.bed === 'kennel' ? [change(lying, duck, 0.25), change(duck, out, 0.7)] : [change(lying, standing, 0.4)];
  const way = walk(points, standing.turn);
  return { steps: [...steps, ...way.steps], turn: way.turn };
}

/** Lies down in a bed when he stands before it. */
function lieDown(bed: Bed, turn: number): Step[] {
  const lying = resting({ bed, isAwake: true });
  const [x, z] = entrance(bed);
  const standing: DogPose = { ...lying, x, z, up: 1 };
  const rest = bed === 'kennel' ? [change(standing, ducked(bed), 0.9), change(ducked(bed), lying, 0.3)] : [change(standing, lying, 0.5)];
  return [change({ ...standing, turn }, standing, 0.3), ...rest];
}

/** Everything he does for an act, step by step. */
export function scriptFor(rest: Rest, act: Act): Script {
  const { bed, isAwake } = rest;
  const [now, awake] = [resting(rest), resting({ bed, isAwake: true })];
  const script = (steps: Step[], after: Rest, isWalk = false): Script => ({ steps, seconds: steps.reduce((sum, s) => sum + s.seconds, 0), after, isWalk });
  switch (act.do) {
    case 'wake': return script(isAwake ? [] : [change(now, awake, 0.35)], { bed, isAwake: true });
    case 'sleep': return script(isAwake ? [change(now, resting({ bed, isAwake: false }), 0.45)] : [], { bed, isAwake: false });
    case 'wag': return script([...(isAwake ? [] : [change(now, awake, 0.25)]), wagging(awake, 1.6, bed === 'blanket' ? -35 : 0)], { bed, isAwake: true });
    case 'move': {
      if (act.to === bed) return script([], rest);
      const out = leave(rest, [entrance(bed), entrance(act.to)]);
      return script([...out.steps, ...lieDown(act.to, out.turn)], { bed: act.to, isAwake: true }, true);
    }
    case 'greet': {
      const points = wayTo(bed, act.at);
      const out = leave(rest, points);
      const back = walk(points.toReversed(), greetingAt(act.at).turn);
      const there: DogPose = { ...awake, ...greetingAt(act.at), up: 1 };
      const towards = there.turn === 180 ? -70 : 70; // vehicles are on the side away from the street
      return script([
        ...out.steps, change({ ...there, turn: out.turn }, there, 0.2), wagging(there, 2.2, towards), ...back.steps, ...lieDown(bed, back.turn),
      ], { bed, isAwake: true }, true);
    }
  }
}

/** The pose at some second of a script. */
export function poseAt({ steps, after }: Script, seconds: number): DogPose {
  let left = seconds;
  for (const step of steps) {
    if (left < step.seconds) return step.pose(left / step.seconds);
    left -= step.seconds;
  }
  return resting(after);
}

/** Seconds until he lifts his head the next time, or until he puts it down again. Different every time, but no surprise in tests. */
export const pauseBefore = (count: number, isAwake: boolean): number => (isAwake ? 4 + (count % 3) : 120 + ((count * 47) % 150));

/** He goes to bed when the lamps are on. Between the two borders he stays where he is, so that he never walks to and fro. */
export const bedFor = (lamps: number, before?: Bed): Bed => (lamps > 0.6 ? 'kennel' : lamps < 0.4 ? 'blanket' : before ?? 'blanket');
