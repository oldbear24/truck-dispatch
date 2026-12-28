import { step } from './path';

// How the truck really moves on the screen. The game says where it should be, and jumps from full speed to standing. Here it brakes, stops
// at the right spot, and speeds up again. It never drives backwards.

export interface Motion { /** Sample of the path, with a fraction. */ at: number; /** Metres per second on the screen. */ speed: number }

export interface Goal {
  /** Where the game has the truck now, and how fast it is there. */
  at: number;
  speed: number;
  /** It has to stop here, if there is something to stop for. */
  hold: number | null;
  /** How hard it brakes for that. */
  brake?: number;
  /** 1 in a world that is as fast as the land is small. In a faster one, everything on the road is faster. */
  pace?: number;
}

export const comfort = 2.4;
const [brakes, engine] = [4.2, 1.7]; // metres per second, each second
/** Metres: whoever is further away than this was not looking for a while. */
const lost = 900;

/** Where the truck is some moments later. */
export function move({ at, speed }: Motion, goal: Goal, seconds: number): Motion {
  const away = (goal.at - at) * step;
  const { pace = 1, brake = comfort * pace } = goal;
  if (seconds > 2 || Math.abs(away) > lost * pace) return { at: goal.hold !== null && goal.speed < 1 ? goal.hold : goal.at, speed: goal.speed };
  let wish = goal.speed + Math.max(-0.35 * goal.speed, Math.min(away / 8, 0.2 * goal.speed + 1.5));
  if (goal.hold !== null) {
    const room = Math.max(0, (goal.hold - at) * step);
    // It rolls on until it is there, also when the game has already stopped.
    wish = Math.min(Math.max(wish, Math.min(speed, 24 * pace), 5), Math.sqrt(2 * brake * room));
    if (room < 0.004) return { at: goal.hold, speed: 0 };
  }
  const next = Math.max(0, Math.max(speed - Math.max(brakes * pace, brake * 1.4) * seconds, Math.min(wish, speed + engine * pace * seconds)));
  const there = at + (((speed + next) / 2) * seconds) / step;
  return { at: goal.hold !== null ? Math.min(goal.hold, Math.max(at, there)) : there, speed: next };
}

const smooth = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

/** A way to the side of the lane: metres from the stop where it begins and ends to go there, and to come back. */
export interface Aside { side: number; enter: readonly [number, number]; leave: readonly [number, number] }

/** How far the truck is to the right of its lane, some metres in front of the stop or, below 0, before it. */
export const asideAt = ({ side, enter, leave }: Aside, ahead: number): number =>
  side * (ahead < 0 || leave[0] > ahead ? smooth((ahead - enter[0]) / (enter[1] - enter[0])) : 1 - smooth((ahead - leave[0]) / (leave[1] - leave[0])));
