import type { VehicleId } from '../garage/catalogue/vehicles';

/** A place on the ground, in metres and degrees. At 0 a vehicle looks along X, and at 90 away from the street. */
export interface Place { x: number; z: number; turn: number }

/** What stands in the yard. A trailer behind a truck belongs to the truck, and only one that stands alone counts here. */
export type Kind = 'truck' | 'van' | 'trailer';
/** Those that drive. A trailer waits until a truck takes it. */
export type Mover = Exclude<Kind, 'trailer'>;
export const kinds = ['truck', 'van', 'trailer'] as const satisfies readonly Kind[];

/** The small city yard as plain data. Its middle is the origin, and the gate is on the side towards the street, along Z. */
export const yard = {
  /** Half the width and half the depth. */
  half: { x: 24, z: 17.5 },
  gate: { from: 0.5, to: 8.5 },
  lamps: [{ x: -22.7, z: -3.2, turn: 90 }, { x: -3.4, z: 6, turn: 90 }, { x: 22.7, z: -2.5, turn: -90 }, { x: 10, z: 16.4, turn: 180 }] satisfies Place[],
  /** Ground under the two real lamps. All others only look like light. */
  lights: [{ x: -13, z: 3 }, { x: 6, z: -2 }],
  /** At Christmas. Trucks turn beside it. */
  tree: { x: 3, z: -13.6 },
  /** Middle of the street, and of the lane beside the yard, which leads west. */
  street: { z: 24.5, near: 22.5 },
};

interface Row {
  /** Middle of the row. Everything in it looks towards the street. */
  x: number;
  z: number;
  count: number;
  /** Size of one place. */
  width: number;
  length: number;
}

/**
 * Trucks and vans have their own places, on both sides of the gate. In front of them is room for the dog. Trailers stand with
 * their backs to the wall behind the vans, which turn in front of them.
 */
export const rows: Record<Kind, Row> = {
  truck: { x: -13, z: 7.7, count: 4, width: 4.2, length: 13.8 },
  van: { x: 18.4, z: 10.7, count: 2, width: 3.6, length: 5.4 },
  trailer: { x: 16.2, z: -11.8, count: 4, width: 3.6, length: 10 },
};

/** The models of the garage that pull a trailer. All others here are vans. */
export const trucks: ReadonlySet<VehicleId> = new Set(['bozena', 'regional', 'longhaul', 'heavy'] satisfies VehicleId[]);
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
const placesOf = (kind: Kind) => {
  const { x, z, count, width } = rows[kind];
  return Array.from({ length: count }, (_, i) => ({ kind, x: x + (i - (count - 1) / 2) * width, z, turn: -90 }));
};

/** All places for vehicles. Everything else names a place by its number in this list. */
export const parking: (Place & { kind: Kind })[] = kinds.flatMap(placesOf);

/** Where the dog lies: on his blanket beside the gate by day, and in his kennel at night. */
export const beds = {
  blanket: { x: 0.3, z: 13, turn: -45 },
  kennel: { x: -1.9, z: 10.2, turn: -90 },
} satisfies Record<string, Place>;
export type Bed = keyof typeof beds;
