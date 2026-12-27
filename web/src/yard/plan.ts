/** A place on the ground, in metres and degrees. At 0 a truck looks along X. */
export interface Place { x: number; z: number; turn: number }

/** The small city yard as plain data. Its middle is the origin, and the gate is on the side towards the street, along Z. */
export const yard = {
  /** Half the width and half the depth. */
  half: { x: 24, z: 17.5 },
  gate: { from: 0.5, to: 8.5 },
  /** Middle of the row of truck places. The trucks in it look towards the street. */
  parking: { x: -13, z: 9.4 },
  lamps: [{ x: -22.7, z: -3.2, turn: 90 }, { x: -3.4, z: 6, turn: 90 }, { x: 22.7, z: -2.5, turn: -90 }, { x: 10, z: 16.4, turn: 180 }] satisfies Place[],
  /** Ground under the two real lamps. All others only look like light. */
  lights: [{ x: -13, z: 3 }, { x: 6, z: -2 }],
  /** Middle of the street, and of the lane beside the yard, which leads west. */
  street: { z: 24.5, near: 22.5 },
};

export const placeCount = 4;
export const placeWidth = 4.2;
export const placeLength = 13.8;
/** A truck with its trailer: half the length and width, and the height. */
export const truckSize = { x: 6.1, y: 3.9, z: 1.28 };

export const truckPlaces: Place[] = Array.from({ length: placeCount }, (_, i) => (
  { x: yard.parking.x + (i - (placeCount - 1) / 2) * placeWidth, z: yard.parking.z, turn: -90 }
));
