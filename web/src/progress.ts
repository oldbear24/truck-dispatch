import { metresBetween } from './ferry/ferries';
import type { Detour, Leg, RoutePoint, Segment, World } from './api';

/** The time in the game, in Unix milliseconds. */
export const gameTime = ({ epoch, speed }: World, now: number) => epoch + (now - epoch) * speed;

/** Index of the stage running at a moment, or the last one after arrival. */
export function stageAt(segments: Segment[], now: number): number {
  const i = segments.findIndex((s) => now < s.endsAt);
  return i < 0 ? segments.length - 1 : i;
}

/** How far a trip has come: a leg, and the driving time completed on its road, or on a detour. */
export interface Reached { leg: number; detour: number | null; driven: number }

/** The driving time stands still during breaks, and starts again with each leg and each detour. */
export function reachedAt(segments: Segment[], now: number): Reached {
  const i = stageAt(segments, now);
  const s = segments[i];
  if (!s) return { leg: 0, detour: null, driven: 0 };
  // A ferry moves, too: the driving time at the other port is one millisecond more.
  const moves = ({ kind }: Segment) => kind === 'drive' || kind === 'ferry';
  if (!moves(s)) {
    // Whoever stands, stands where the last drive has ended.
    const last = segments.slice(0, i).findLast((d) => moves(d) && d.leg === s.leg) ?? { ...s, driveTo: s.driveFrom };
    return { leg: s.leg, detour: last.detour ?? null, driven: last.driveTo };
  }
  const share = Math.min(1, Math.max(0, (now - s.startsAt) / (s.endsAt - s.startsAt)));
  return { leg: s.leg, detour: s.detour ?? null, driven: s.driveFrom + (s.driveTo - s.driveFrom) * share };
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
  if (t > 0 && t < 1 && b[2] - a[2] === 1 && lo > 1 && points[lo - 2]![2] === a[2]) return atSea(points, lo, t);
  return { position: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], next: lo };
}

/** All points of a way over the sea have the same driving time, and only the last one has a millisecond more. So there the share of the metres counts. */
function atSea(points: RoutePoint[], last: number, share: number): { position: [number, number]; next: number } {
  let first = last - 1;
  while (first > 0 && points[first - 1]![2] === points[first]![2]) first--;
  let goal = share * metresOf(points, first, last);
  for (let i = first + 1; ; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const long = metresBetween(a, b);
    if (goal > long && i < last) { goal -= long; continue; }
    const t = Math.min(1, goal / (long || 1));
    return { position: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], next: i };
  }
}
const seas = new WeakMap<RoutePoint[], Map<number, number>>();
function metresOf(points: RoutePoint[], first: number, last: number): number {
  const known = seas.get(points) ?? new Map<number, number>();
  seas.set(points, known);
  let sum = known.get(first);
  if (sum === undefined) {
    sum = 0;
    for (let i = first + 1; i <= last; i++) sum += metresBetween(points[i - 1]!, points[i]!);
    known.set(first, sum);
  }
  return sum;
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

interface Running { legs: Leg[]; segments: Segment[]; detours?: Detour[] }

/** All roads that a trip needs. */
export const roadIdsOf = ({ legs, detours = [] }: Pick<Running, 'legs' | 'detours'>) => [...legs, ...detours].map((r) => r.routeId);

/** Where the truck of a trip is, or undefined while the road there is not loaded. Without the road of a detour, it stays where it has left the main one. */
export function positionAt({ legs, segments, detours }: Running, roads: Roads, now: number): [number, number] | undefined {
  const { leg, detour, driven } = reachedAt(segments, now);
  const aside = detour !== null && roads.get(detours?.[detour]?.routeId ?? '');
  if (aside) return positionOn(aside, driven);
  const road = roads.get(legs[leg]?.routeId ?? '');
  if (detour === null) return road && positionOn(road, driven);
  const before = stretchesOf(segments, leg).findLast((s) => s.detour === null && s.startsAt <= now);
  return road && positionOn(road, before?.to ?? 0);
}

/** A part of a leg that is driven on one road without leaving it. */
interface Stretch { detour: number | null; startsAt: number; from: number; to: number }

function stretchesOf(segments: Segment[], leg: number): Stretch[] {
  const list: Stretch[] = [];
  for (const { kind, startsAt, driveFrom, driveTo, ...s } of segments) {
    if ((kind !== 'drive' && kind !== 'ferry') || s.leg !== leg) continue;
    const detour = s.detour ?? null;
    const last = list.at(-1);
    if (last?.detour === detour && driveFrom <= last.to) last.to = driveTo;
    else list.push({ detour, startsAt, from: driveFrom, to: driveTo });
  }
  return list;
}

/** The points of a road between two driving times. There are always at least two. */
function lineBetween(points: RoutePoint[], from: number, to: number): [number, number][] {
  const [a, b] = [locate(points, from), locate(points, to)];
  const between = lineOf(points.slice(a.next, b.next));
  const isDouble = between[0]?.every((n, i) => n === a.position[i]);
  return [a.position, ...between.slice(isDouble ? 1 : 0), b.position];
}

/** The parts of a leg that are really driven, with their roads. A detour whose road is not known is left out. */
function piecesOf({ legs, segments, detours }: Running, roads: Roads, leg: number) {
  const list = stretchesOf(segments, leg);
  const all: Stretch[] = list.length ? list : [{ detour: null, startsAt: 0, from: 0, to: Infinity }];
  return all.flatMap((s) => {
    const road = roads.get((s.detour === null ? legs[leg]?.routeId : detours?.[s.detour]?.routeId) ?? '');
    return road ? [{ ...s, road }] : [];
  });
}

/** The whole way of each leg with its detours. It is empty while the road is not loaded. */
export const waysOf = (trip: Running, roads: Roads): [number, number][][] =>
  trip.legs.map((_, i) => piecesOf(trip, roads, i).flatMap((p) => lineBetween(p.road, p.from, p.to)));

/** The way of each leg, split where the truck is, or undefined until the roads of all legs are loaded. A part without a road is null. */
export function splitTrip(trip: Running, roads: Roads, now: number) {
  const { legs, segments } = trip;
  if (!legs.every((l) => roads.has(l.routeId))) return undefined;
  const reached = reachedAt(segments, now);
  const ways = waysOf(trip, roads);
  return legs.map((_, i) => {
    if (i !== reached.leg) return i < reached.leg ? { behind: ways[i]!, ahead: null } : { behind: null, ahead: ways[i]! };
    const pieces = piecesOf(trip, roads, i);
    const current = Math.max(0, pieces.findLastIndex((p) => p.startsAt <= now));
    const [behind, ahead]: [number, number][][] = [[], []];
    pieces.forEach((p, k) => {
      // On a detour whose road is missing, the truck waits at the end of the part before.
      const at = k < current ? p.to : k > current ? p.from : p.detour === reached.detour ? reached.driven : p.to;
      if (k <= current) behind!.push(...lineBetween(p.road, p.from, at));
      if (k >= current) ahead!.push(...lineBetween(p.road, at, p.to));
    });
    return { behind: behind!, ahead: ahead! };
  });
}
