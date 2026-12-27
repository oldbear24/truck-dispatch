import type { YardPlan } from './models/plans';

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
  /** Radius around the target that gets shadows. */
  shadow: number;
  /** Distances at which the world starts to fade and is gone. */
  fog: [number, number];
  /** Where the two real lamps stand, and how strong they are. */
  lamps: { at: [number, number, number]; power: number }[];
}

export const truckView: View = {
  target: [0, 1.75, 0],
  radius: 7.3,
  around: 40,
  above: 12,
  nearest: 9.5,
  farthest: 28,
  clear: 2.5,
  reach: 0,
  shadow: 12,
  fog: [110, 290],
  lamps: [{ at: [6.5, 7, 6.5], power: 95 }, { at: [-6.5, 6.6, 6], power: 60 }],
};

/** The camera for a yard of any size. */
export function yardView({ half, lights }: YardPlan): View {
  const corner = Math.hypot(half.x, half.z);
  const radius = corner * 0.9 + 3;
  const fade = Math.max(110, corner * 3.2);
  return {
    target: [0, 2.5, 1 + half.z * 0.15],
    radius,
    around: 116,
    above: 33,
    nearest: 24,
    farthest: radius * 3.8,
    clear: 17,
    reach: corner * 0.65,
    shadow: corner * 1.16,
    fog: [fade, fade * 2.6],
    lamps: lights.map(([x, z]) => ({ at: [x, 8, z], power: 210 })),
  };
}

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
