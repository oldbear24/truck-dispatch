import type { BuildingKind, Level } from './buildings';
import type { Point } from './kit';

/** Yards as plain data. A new size needs one more entry here. All numbers are metres and degrees. */
export type YardSize = 'small' | 'medium' | 'large';

export interface Place {
  x: number;
  z: number;
  /** At 0 a plot looks along Z. A truck looks along X. */
  turn: number;
}

export interface YardPlan {
  title: string;
  /** Half the width and half the depth. The middle of the yard is the origin, and the gate is on the Z side. */
  half: { x: number; z: number };
  plots: Place[];
  /** Highest level that has room here. What is missing cannot be built. */
  allowed: Partial<Record<BuildingKind, Level>>;
  /** Rows of truck places side by side, `x` and `z` in the middle of the row. */
  parking: (Place & { count: number })[];
  /** Number of the place where the player's own truck stands. */
  own: number;
  /** How many other trucks stand in the yard. */
  others: number;
  gate: { from: number; to: number; house: boolean };
  border: 'fence' | 'wall';
  surroundings: 'town' | 'country' | 'motorway';
  /** Middle of the main lane. */
  lane: number;
  lamps: Place[];
  /** Ground under the two real lamps. All other lamps only look like light. */
  lights: [Point, Point];
}

const row = (count: number, first: number, step: number, z: number, turn: number): Place[] =>
  Array.from({ length: count }, (_, i) => ({ x: first + i * step, z, turn }));

export const plans: Record<YardSize, YardPlan> = {
  small: {
    title: 'Small city yard',
    half: { x: 24, z: 17.5 },
    plots: row(3, -15, 15, -11, 0),
    allowed: { workshop: 2, warehouse: 3, office: 3 },
    parking: [{ x: -13, z: 9.4, turn: -90, count: 4 }],
    own: 1,
    others: 1,
    gate: { from: 0.5, to: 8.5, house: false },
    border: 'wall',
    surroundings: 'town',
    lane: -1.6,
    lamps: [{ x: -22.7, z: -3.2, turn: 90 }, { x: -3.4, z: 6, turn: 90 }, { x: 22.7, z: -2.5, turn: -90 }, { x: 10, z: 16.4, turn: 180 }],
    lights: [[-13, 3], [6, -2]],
  },
  medium: {
    title: 'Industrial yard',
    half: { x: 33, z: 22 },
    plots: [...row(4, -22.5, 15, -14.4, 0), ...row(2, 11, 14, 14, 180)],
    allowed: { workshop: 3, warehouse: 3, office: 3 },
    parking: [{ x: -19, z: 13.2, turn: -90, count: 5 }],
    own: 2,
    others: 1,
    gate: { from: -5.4, to: 3, house: false },
    border: 'fence',
    surroundings: 'country',
    lane: 0,
    lamps: [
      ...row(3, -15, 15, -8.1, 0), { x: -31.6, z: 2.5, turn: 90 }, { x: 31.6, z: 2.5, turn: -90 }, { x: -7.3, z: 12, turn: -90 },
      { x: 4.1, z: 20.6, turn: 160 },
    ],
    lights: [[-19, 4], [2, -5]],
  },
  large: {
    title: 'Motorway hub',
    half: { x: 61, z: 37 },
    plots: [...row(7, -45, 15, -29.4, 0), ...[-10, 5, 20].map((z) => ({ x: 53, z, turn: -90 }))],
    allowed: { workshop: 3, warehouse: 3, office: 3, fuel: 3, wash: 3 },
    parking: [{ x: -21, z: -3.5, turn: -90, count: 15 }, { x: -21, z: 28.2, turn: -90, count: 15 }],
    own: 22,
    others: 19,
    gate: { from: 16, to: 29, house: true },
    border: 'fence',
    surroundings: 'motorway',
    lane: -17.2,
    lamps: [
      ...row(4, -37.5, 30, -23, 0), ...row(3, -44, 23, 4.6, 0), ...row(2, -32.5, 23, 35.9, 180), { x: 14, z: -3, turn: 90 }, { x: 14, z: 28, turn: 90 },
      { x: 45.6, z: 12.5, turn: -90 }, { x: 45.6, z: -2.5, turn: -90 }, { x: -59.6, z: -14, turn: 90 }, { x: -59.6, z: 12, turn: 90 },
    ],
    lights: [[-12, 16], [20, -14]],
  },
};

export const placeWidth = 4.2;
export const placeLength = 13.8;

/** Every single truck place of a yard. */
export function truckPlaces({ parking }: YardPlan): Place[] {
  return parking.flatMap(({ x, z, turn, count }) => row(count, x - ((count - 1) / 2) * placeWidth, placeWidth, z, turn));
}

/** The point in front of a plot, `out` metres from its middle. */
export function inFrontOf({ x, z, turn }: Place, out: number): Point {
  const angle = (turn * Math.PI) / 180;
  return [x + Math.sin(angle) * out, z + Math.cos(angle) * out];
}

/** Places for the other trucks, spread over the yard but always the same. */
export function takenPlaces(plan: YardPlan): Place[] {
  const free = truckPlaces(plan).filter((_, i) => i !== plan.own);
  return free
    .map((place, i) => ({ place, order: (i * 7 + 3) % free.length }))
    .sort((a, b) => a.order - b.order)
    .slice(0, plan.others)
    .map(({ place }) => place);
}
