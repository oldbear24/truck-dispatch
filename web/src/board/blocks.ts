import type { BlockId } from '../address';
import type { Leg, NextLoad, Segment, Stop, Trip, Truck } from '../api';
import { type Planned, stepsOf } from '../fleet';
import { delayTexts } from '../road/delays';

/** What a part of a trip looks like. An empty drive earns nothing, so it does not look like a drive with a load. */
export type PartLook = 'drive' | 'empty' | 'work' | 'break' | 'rest' | 'sea' | 'trouble';
export interface Part { look: PartLook; startsAt: number; endsAt: number }

interface Shared {
  startsAt: number;
  endsAt: number;
  parts: Part[];
  /** By how many milliseconds, or 0. */
  lateBy: number;
  byDispatcher: boolean;
  /** Why and how long it stands on the road, one text for each time. */
  delays: string[];
  /** Where it fills up, or null. The station of a city has no stop, and the own one neither. */
  refuel: { stop: Stop | null; isOwn: boolean } | null;
}

/** One trip in the row of a vehicle. A load has its own number, and an empty drive that of its step. */
export type Block = Shared & ({ id: 'now'; load: Trip } | { id: Exclude<BlockId, 'now'>; load: Planned });

function lookOf({ kind, leg }: Segment, legs: Leg[]): PartLook {
  if (kind === 'drive') return legs[leg]?.loaded ? 'drive' : 'empty';
  if (kind === 'break' || kind === 'rest') return kind;
  if (kind === 'park' || kind === 'harbour') return 'rest';
  if (kind === 'ferry') return 'sea';
  return kind === 'load' || kind === 'unload' || kind === 'swap' || kind === 'refuel' || kind === 'service' || kind === 'workshop' ? 'work' : 'trouble';
}

/** The parts of a trip, where stages that look the same are one. A server from before the board sends no stages of next loads. */
export function partsOf(segments: Segment[] | undefined, legs: Leg[], startsAt: number, endsAt: number): Part[] {
  if (!segments?.length) return [{ look: legs.some((l) => l.loaded) ? 'drive' : 'empty', startsAt, endsAt }];
  const parts: Part[] = [];
  for (const s of segments) {
    const look = lookOf(s, legs);
    const last = parts.at(-1);
    if (last?.look === look) last.endsAt = s.endsAt;
    else parts.push({ look, startsAt: s.startsAt, endsAt: s.endsAt });
  }
  return parts;
}

function refuelOf({ segments = [], fuel }: Pick<NextLoad, 'segments' | 'fuel'>): Shared['refuel'] {
  const stage = segments.find((s) => s.kind === 'refuel');
  return stage ? { stop: stage.stop ?? null, isOwn: fuel?.stop?.at === 'yard' } : null;
}

const shared = (load: Trip | Planned, startsAt: number): Shared => ({
  startsAt, endsAt: load.arrivesAt, parts: partsOf(load.segments, load.legs, startsAt, load.arrivesAt),
  // An empty drive cannot be late.
  lateBy: load.dueAt === null || load.cargo === null ? 0 : Math.max(0, load.arrivesAt - load.dueAt), byDispatcher: load.byDispatcher === true, delays: delayTexts(load), refuel: refuelOf(load),
});

/** Where the driver rests by plan, before a step. */
export function restsOf(truck: Truck, now: number): { startsAt: number; endsAt: number }[] {
  let free = truck.trip?.arrivesAt ?? now;
  return stepsOf(truck).flatMap(({ restsUntil, departsAt, arrivesAt }) => {
    const rest = { startsAt: free, endsAt: Math.min(restsUntil ?? 0, departsAt) };
    free = arrivesAt;
    return rest.endsAt > rest.startsAt ? [rest] : [];
  });
}

/** The running trip of a vehicle and its next steps. */
export function blocksOf(truck: Truck): Block[] {
  const { trip } = truck;
  return [
    ...(trip ? [{ id: 'now' as const, load: trip, ...shared(trip, trip.departedAt) }] : []),
    ...stepsOf(truck).map((load) => ({ id: load.kind === 'drive' ? `step-${load.step ?? ''}` as const : load.freightId, load, ...shared(load, load.departsAt) })),
  ];
}

export const blockOf = (truck: Truck | undefined, id: BlockId | undefined) => (truck && blocksOf(truck).find((b) => b.id === id)) ?? null;

/** How much a block can say about itself. */
export const roomFor = (width: number): 'all' | 'name' | 'none' => (width >= 84 ? 'all' : width >= 44 ? 'name' : 'none');
