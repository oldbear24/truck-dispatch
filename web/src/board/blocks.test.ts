import { describe, expect, it } from 'vitest';
import type { Leg, NextLoad, Segment, Trip, Truck } from '../api';
import { blockOf, blocksOf, partsOf, roomFor } from './blocks';

const legs = [{ loaded: false }, { loaded: true }] as Leg[];
const stage = (kind: Segment['kind'], leg: number, startsAt: number, endsAt: number) => ({ kind, leg, startsAt, endsAt }) as Segment;
const stages = [stage('drive', 0, 0, 10), stage('load', 1, 10, 14), stage('drive', 1, 14, 30), stage('break', 1, 30, 33), stage('drive', 1, 33, 40), stage('rest', 1, 40, 60), stage('drive', 1, 60, 70), stage('unload', 1, 70, 75)];

const trip = { id: 7, to: 'kiel', legs, segments: stages, departedAt: 0, arrivesAt: 75, dueAt: 80 } as Trip;
const next = { freightId: 21, to: 'brno', legs: [legs[1]], departsAt: 75, arrivesAt: 120, dueAt: 100, byDispatcher: true } as NextLoad;
const truck = { trip, next, afterNext: { ...next, freightId: 22, departsAt: 120, arrivesAt: 150, dueAt: 150, byDispatcher: false } } as Truck;

describe('the parts of a trip', () => {
  it('show the empty drive, the work and every stop apart from driving with the load', () => {
    expect(partsOf(stages, legs, 0, 75).map((p) => p.look)).toEqual(['empty', 'work', 'drive', 'break', 'drive', 'rest', 'drive', 'work']);
  });

  it('count filling up as work', () => {
    const list = [stage('refuel', 0, 0, 4), ...stages];
    expect(partsOf(list, legs, 0, 75)[0]!.look).toBe('work');
    expect(blocksOf({ trip: { ...trip, segments: list }, next: null } as Truck)[0]!.refuel).toEqual({ stop: null, isOwn: false });
    expect(blocksOf({ trip: { ...trip, segments: list, fuel: { stop: { at: 'yard' } } }, next: null } as unknown as Truck)[0]!.refuel).toEqual({ stop: null, isOwn: true });
    expect(blocksOf(truck).map((b) => b.refuel)).toEqual([null, null, null]);
  });

  it('are together where they look the same', () => {
    expect(partsOf([stage('drive', 1, 0, 10), stage('drive', 1, 10, 25)], legs, 0, 25)).toEqual([{ look: 'drive', startsAt: 0, endsAt: 25 }]);
  });

  it('are one drive while the server does not tell the stages', () => {
    expect(partsOf(undefined, legs, 5, 9)).toEqual([{ look: 'drive', startsAt: 5, endsAt: 9 }]);
    expect(partsOf([], [legs[0]!], 5, 9)).toEqual([{ look: 'empty', startsAt: 5, endsAt: 9 }]);
  });
});

describe('the row of a vehicle', () => {
  it('has the running trip and both next loads at their times', () => {
    expect(blocksOf(truck).map((b) => [b.id, b.startsAt, b.endsAt])).toEqual([['now', 0, 75], [21, 75, 120], [22, 120, 150]]);
  });

  it('knows what is late, and who has booked it', () => {
    expect(blocksOf(truck).map((b) => [b.lateBy, b.byDispatcher])).toEqual([[0, false], [20, true], [0, false]]);
  });

  it('is empty for a parked vehicle, and knows no second load from an old server', () => {
    expect(blocksOf({ trip: null, next: null } as Truck)).toEqual([]);
    expect(blocksOf({ trip, next } as Truck)).toHaveLength(2);
  });

  it('finds a trip by what stands in the address', () => {
    expect(blockOf(truck, 'now')?.load).toBe(trip);
    // A next load is one kind of step now, so the block says more than the load of the server.
    expect(blockOf(truck, 21)?.load).toMatchObject({ ...next, kind: 'load' });
    expect([blockOf(truck, 99), blockOf(truck, undefined), blockOf(undefined, 'now')]).toEqual([null, null, null]);
  });
});

it('a narrow block says less', () => {
  expect([200, 60, 10].map(roomFor)).toEqual(['all', 'name', 'none']);
});

it('trouble looks different from a break, and is told in words', () => {
  const held = [stage('drive', 1, 0, 10), stage('wait', 1, 10, 12), stage('repair', 1, 12, 20), stage('break', 1, 20, 25)];
  expect(partsOf(held, legs, 0, 25).map((p) => p.look)).toEqual(['drive', 'trouble', 'break']);
  expect(blocksOf({ ...truck, trip: { ...trip, segments: held } } as Truck)[0]!.delays).toHaveLength(2);
});
