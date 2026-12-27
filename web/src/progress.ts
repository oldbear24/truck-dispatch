import type { Leg, RoutePoint, Segment, World } from './api';

/** The time in the game, in Unix milliseconds. */
export const gameTime = ({ epoch, speed }: World, now: number) => epoch + (now - epoch) * speed;

/** Index of the stage running at a moment, or the last one after arrival. */
export function stageAt(segments: Segment[], now: number): number {
  const i = segments.findIndex((s) => now < s.endsAt);
  return i < 0 ? segments.length - 1 : i;
}

/** How far a trip has come: a leg, and the driving time completed on its road. */
export interface Reached { leg: number; driven: number }

/** The driving time stands still during breaks, and starts again with each leg. */
export function reachedAt(segments: Segment[], now: number): Reached {
  const s = segments[stageAt(segments, now)];
  if (!s) return { leg: 0, driven: 0 };
  const share = Math.min(1, Math.max(0, (now - s.startsAt) / (s.endsAt - s.startsAt)));
  return { leg: s.leg, driven: s.driveFrom + (s.driveTo - s.driveFrom) * share };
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

/** The lines of the roads that are known so far, by route. */
export type Roads = ReadonlyMap<string, RoutePoint[]>;

interface Running { legs: Leg[]; segments: Segment[] }

/** Where the truck of a trip is, or undefined while the road there is not loaded. */
export function positionAt({ legs, segments }: Running, roads: Roads, now: number): [number, number] | undefined {
  const { leg, driven } = reachedAt(segments, now);
  const road = roads.get(legs[leg]?.routeId ?? '');
  return road && positionOn(road, driven);
}

/** The same split for each leg of a trip, or undefined until all of its roads are loaded. A part without a road is null. */
export function splitTrip({ legs, segments }: Running, roads: Roads, now: number) {
  const reached = reachedAt(segments, now);
  const lines = legs.map((l) => roads.get(l.routeId));
  if (!lines.every((l) => l !== undefined)) return undefined;
  return lines.map((road, i) => (
    i < reached.leg ? { behind: lineOf(road), ahead: null }
      : i > reached.leg ? { behind: null, ahead: lineOf(road) }
        : splitRoute(road, reached.driven)
  ));
}
