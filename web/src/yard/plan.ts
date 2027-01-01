import type { VehicleId } from '../garage/catalogue/vehicles';

/** A place on the ground, in metres and degrees. At 0 a vehicle looks along X, and at 90 away from the street. */
export interface Place { x: number; z: number; turn: number }

/** What parks in the yard. A trailer behind a truck belongs to the truck, and only one that stands alone counts here. */
export type Kind = 'truck' | 'van' | 'trailer';
/** Those that drive. A trailer waits until a truck takes it. */
export type Mover = Exclude<Kind, 'trailer'>;
export const kinds = ['truck', 'van', 'trailer'] as const satisfies readonly Kind[];

/** A yard grows with its company. What was there before stays where it is, except that the back moves away. */
export type YardSize = 'small' | 'medium' | 'large';
export const yardSizes = ['small', 'medium', 'large'] as const satisfies readonly YardSize[];

/** The own land at a terminal, an airport or a quay has the same three sizes, in metres: along its front, and from there to its back. */
export const landSizes: Record<YardSize, { wide: number; deep: number }> = { small: { wide: 86, deep: 45.5 }, medium: { wide: 131, deep: 45.5 }, large: { wide: 159, deep: 73 } };

/** What is the same in every size: the corner with the gate, the first places and the dog. The gate is on the side towards the street, along Z. */
export const yard = {
  right: 24,
  front: 17.5,
  gate: { from: 0.5, to: 8.5 },
  /** Middle of the street, and of the lane beside the yard, which leads west. */
  street: { z: 24.5, near: 22.5 },
};

export interface Row {
  kind: Kind;
  /** Middle of the row. Everything in it looks towards the street. */
  x: number;
  z: number;
  count: number;
  /** Its places are counted from the right, because it goes on to the left from an older one. */
  isFromRight?: boolean;
}

export interface YardPlan {
  size: YardSize;
  /** The other two sides of the wall. */
  left: number;
  back: number;
  rows: Row[];
  /** The middle of each plot. At 0 it looks along Z, towards the street. They are counted from the right, so that new ones come on the left. */
  plots: Place[];
  lamps: Place[];
  /** Ground under the two real lamps. All others only look like light. */
  lights: { x: number; z: number }[];
  /** At Christmas. Trucks turn beside it. */
  tree: { x: number; z: number };
  /** What the light and the camera look at, if it is not a yard with its corner at the gate. */
  middle?: [number, number, number];
  /** All places for vehicles. Everything else names a place by its number in this list. */
  parking: (Place & { kind: Kind })[];
}

/** Size of one place. */
export const placeSize: Record<Kind, { width: number; length: number }> = {
  truck: { width: 4.2, length: 13.8 }, van: { width: 3.6, length: 5.4 }, trailer: { width: 3.6, length: 10 },
};
/** Size of every plot. There are two metres between two of them, where a crane has room. */
export const plotSize = { width: 13, depth: 11.5, step: 15 };

/**
 * Trucks and vans have their own places, on both sides of the gate. In front of them is room for the dog. Trailers stand
 * behind the vans, which turn in front of them, and a lane behind the trailers leads to the first plot.
 */
const first: Row[] = [{ kind: 'truck', x: -13, z: 7.7, count: 4 }, { kind: 'van', x: 18.4, z: 10.7, count: 2 }, { kind: 'trailer', x: 16.2, z: -6.8, count: 4 }];
const firstLamps: Place[] = [{ x: -3.4, z: 6, turn: 90 }, { x: 22.7, z: 1.5, turn: -90 }, { x: 10, z: 16.4, turn: 180 }];
const along = (count: number, z: number): Place[] => Array.from({ length: count }, (_, i) => ({ x: 15 - i * plotSize.step, z, turn: 0 }));

function planOf(plan: Omit<YardPlan, 'parking'>): YardPlan {
  const parking = kinds.flatMap((kind) => plan.rows.filter((row) => row.kind === kind).flatMap(({ x, z, count, isFromRight }) => (
    Array.from({ length: count }, (_, i) => ({ kind, x: x + (i - (count - 1) / 2) * placeSize[kind].width * (isFromRight ? -1 : 1), z, turn: -90 }))
  )));
  return { ...plan, parking };
}

export const plans: Record<YardSize, YardPlan> = {
  small: planOf({
    size: 'small', left: -24, back: -28, rows: first, plots: along(3, -21.6),
    lamps: [...firstLamps, { x: -22.7, z: -3.2, turn: 90 }, { x: 7.5, z: -15, turn: 0 }, { x: -7.5, z: -27, turn: 0 }],
    lights: [{ x: -13, z: 3 }, { x: 6, z: -9 }], tree: { x: 6.5, z: -12.2 },
  }),
  medium: planOf({
    size: 'medium', left: -69, back: -28, plots: along(6, -21.6),
    rows: [...first, { kind: 'truck', x: -38.2, z: 7.7, count: 8, isFromRight: true }, { kind: 'trailer', x: -62.3, z: 7.7, count: 3, isFromRight: true }],
    lamps: [...firstLamps, { x: 7.5, z: -15, turn: 0 }, { x: -22.5, z: -15, turn: 0 }, { x: -52.5, z: -15, turn: 0 }, { x: -67.7, z: -3, turn: 90 }, { x: -30, z: 16.4, turn: 180 }],
    lights: [{ x: -38, z: -4 }, { x: 2, z: -8 }], tree: { x: 6.5, z: -12.2 },
  }),
  // Two plots on the right look at the lane from the gate, so trailers wait on the left here.
  large: planOf({
    size: 'large', left: -97, back: -55.6,
    plots: [...along(8, -49.25), { x: 17.6, z: -10.6, turn: -90 }, { x: 17.6, z: -25.6, turn: -90 }],
    rows: [
      ...first.filter(({ kind }) => kind !== 'trailer'), { kind: 'truck', x: -50.8, z: 7.7, count: 14, isFromRight: true }, { kind: 'truck', x: -29.8, z: -21.4, count: 12, isFromRight: true },
      { kind: 'trailer', x: -67.6, z: -19.5, count: 6, isFromRight: true }, { kind: 'trailer', x: -88.9, z: 7.7, count: 4, isFromRight: true }, { kind: 'van', x: -88.9, z: -23.6, count: 4, isFromRight: true },
    ],
    lamps: [
      ...firstLamps, { x: 7.5, z: -44.2, turn: 0 }, { x: -22.5, z: -44.2, turn: 0 }, { x: -52.5, z: -44.2, turn: 0 }, { x: -82.5, z: -44.2, turn: 0 }, { x: -30, z: 16.4, turn: 180 },
      { x: -62, z: 16.4, turn: 180 }, { x: -95.7, z: -6, turn: 90 }, { x: 22.7, z: -37, turn: -90 }, { x: -2.6, z: -18, turn: 90 },
    ],
    lights: [{ x: -52, z: -8 }, { x: 2, z: -32 }], tree: { x: 8.2, z: -37 },
  }),
};

/** The models of the garage that pull a trailer. All others here are vans. */
export const trucks: ReadonlySet<VehicleId> = new Set(['bozena', 'murmel', 'pelikan', 'regional', 'longhaul', 'heavy'] satisfies VehicleId[]);
/** How far the middle of a truck with its trailer is behind the point where both are joined, which is the origin of their models. */
export const middleOfTruck = 1.4;
/** The same for a trailer alone. */
export const middleOfTrailer = 2.75;

/** Half the length and width of a vehicle without its mirrors, and its height. */
export interface Measures { x: number; y: number; z: number; /** How far its middle is in front of the middle of its place. */ ahead?: number }
/** A truck counts with its trailer. */
export const sizes: Record<Kind, Measures> = {
  truck: { x: 6.2, y: 3.92, z: 1.3 },
  van: { x: 2.75, y: 2.65, z: 1.05 },
  trailer: { x: 4.8, y: 3.92, z: 1.3 },
};
/** Where the dog lies: on his blanket beside the gate by day, and in his kennel at night. */
export const beds = {
  blanket: { x: 0.3, z: 13, turn: -45 },
  kennel: { x: -1.9, z: 10.2, turn: -90 },
} satisfies Record<string, Place>;
export type Bed = keyof typeof beds;
