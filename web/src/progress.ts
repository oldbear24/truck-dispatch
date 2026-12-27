import type { RoutePoint, Segment, World } from './api';

/** The time in the game, in Unix milliseconds. */
export const gameTime = ({ epoch, speed }: World, now: number) => epoch + (now - epoch) * speed;

/** Index of the stage running at a moment, or the last one after arrival. */
export function stageAt(segments: Segment[], now: number): number {
  const i = segments.findIndex((s) => now < s.endsAt);
  return i < 0 ? segments.length - 1 : i;
}

/** Driving time completed at a moment. It stands still during breaks. */
export function drivenAt(segments: Segment[], now: number): number {
  const s = segments[stageAt(segments, now)];
  if (!s) return 0;
  const share = Math.min(1, Math.max(0, (now - s.startsAt) / (s.endsAt - s.startsAt)));
  return s.driveFrom + (s.driveTo - s.driveFrom) * share;
}

/** Finds the truck on a route: its position and the index of the next point. */
function locate(points: RoutePoint[], driven: number): { position: [number, number]; next: number } {
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]![2] < driven) lo = mid + 1;
    else hi = mid;
  }
  const b = points[lo]!;
  const a = points[Math.max(0, lo - 1)]!;
  const t = b[2] > a[2] ? Math.min(1, Math.max(0, (driven - a[2]) / (b[2] - a[2]))) : 1;
  return { position: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], next: lo };
}

export const positionOn = (points: RoutePoint[], driven: number) => locate(points, driven).position;

export const lineOf = (points: RoutePoint[]) => points.map(([lon, lat]): [number, number] => [lon, lat]);

/** Splits a route where the truck is: the road behind it and the road ahead. */
export function splitRoute(points: RoutePoint[], driven: number) {
  const { position, next } = locate(points, driven);
  return { behind: [...lineOf(points.slice(0, next)), position], ahead: [position, ...lineOf(points.slice(next))] };
}
