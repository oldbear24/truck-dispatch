import type { RoutePoint, Segment, Trip, Truck } from '../api';

const hour = 3_600_000;

/**
 * A vehicle that stands at the road is on no trip. For "Ride along" it gets one with the road on which it came: it has just
 * driven up to the stop, and stands there for as long as somebody looks.
 */
export function parkedAt(truck: Truck, road: RoutePoint[] | undefined): Truck | null {
  const { at } = truck;
  if (!at?.routeId || !road || road.length < 2) return null;
  const end = road.at(-1)![2];
  const driven = Math.min(at.drivenMs ?? 0, end);
  const until = at.since + 10_000 * hour;
  const part = (kind: Segment['kind'], startsAt: number, endsAt: number, driveFrom: number, driveTo: number, stop?: Segment['stop']): Segment => ({ kind, leg: 0, startsAt, endsAt, driveFrom, driveTo, stop });
  const trip: Trip = {
    id: -truck.id, from: at.load?.from ?? '', to: at.load?.to ?? '', legs: [{ fromPlace: null, toPlace: null, routeId: at.routeId, meters: 1, loaded: at.load != null }], meters: 1,
    departedAt: at.since - hour, arrivesAt: until + hour, cargo: at.load?.cargo ?? null, tonnes: at.load?.tonnes ?? null, reward: null, dueAt: null, income: null,
    segments: [part('drive', at.since - hour, at.since, 0, driven), part('park', at.since, until, driven, driven, at.stop), part('drive', until, until + hour, driven, end)],
  };
  return { ...truck, trip };
}
