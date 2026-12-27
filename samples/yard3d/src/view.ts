export interface View {
  /** Point the camera turns around. */
  target: [number, number, number];
  /** Radius in metres that has to fit on the screen. */
  radius: number;
  /** First direction: degrees around the target, and degrees above the ground. */
  around: number;
  above: number;
  nearest: number;
  farthest: number;
  /** The camera stays above this height in metres, over all buildings and away from the ground. */
  clear: number;
  /** How far the target can be moved from its place. */
  reach: number;
  /** Radius around the target that gets sharp shadows. */
  shadow: number;
  /** Where the two real lamps stand, and how strong they are. */
  lamps: { at: [number, number, number]; power: number }[];
}

export const views: Record<'truck' | 'yard', View> = {
  truck: {
    target: [0, 1.75, 0], radius: 7.3, around: 40, above: 12, nearest: 9.5, farthest: 28, clear: 2.5, reach: 0, shadow: 12,
    lamps: [{ at: [6.5, 7, 6.5], power: 95 }, { at: [-6.5, 6.6, 6], power: 60 }],
  },
  yard: {
    target: [0, 2.5, 3.5], radius: 37, around: 116, above: 33, nearest: 24, farthest: 140, clear: 17, reach: 26, shadow: 46,
    lamps: [{ at: [-19, 8, 4], power: 210 }, { at: [2, 8, -5], power: 210 }],
  },
};

/** Steepest view from above, in degrees above the ground. */
export const highest = 80;

/** Flattest view at a distance, in degrees above the ground. The closer the camera, the steeper it has to look. */
export function lowest({ clear, target }: View, distance: number): number {
  return (Math.asin(Math.min(1, Math.max(0.02, (clear - target[1]) / distance))) * 180) / Math.PI;
}

/** Distance at which a radius fits on a screen of any shape. */
export function fitDistance(radius: number, fieldOfView: number, aspect: number): number {
  const half = (fieldOfView * Math.PI) / 360;
  const across = Math.atan(Math.tan(half) * aspect);
  // The factors come from the flat shape of a truck and a yard, which need less height than width.
  return radius / Math.sin(Math.min(across * 1.2, half * 1.55));
}

/** Camera place for a direction and distance around a target. */
export function placeAround([x, y, z]: [number, number, number], around: number, above: number, distance: number): [number, number, number] {
  const [a, h] = [(around * Math.PI) / 180, (above * Math.PI) / 180];
  return [x + Math.cos(a) * Math.cos(h) * distance, y + Math.sin(h) * distance, z + Math.sin(a) * Math.cos(h) * distance];
}
