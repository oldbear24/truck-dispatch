import { describe, expect, it } from 'vitest';
import type { Trip, Truck } from './api';
import { type Running, findArrivals } from './arrivals';

const minute = 60_000;
const on = (truck: number, trip: number, arrivesAt = 0) => ({ id: truck, cityId: null, trip: { id: trip, arrivesAt } as Trip }) as Truck;
const parked = (truck: number) => ({ id: truck, cityId: 'kiel', trip: null }) as Truck;

/** Plays messages one after another and lists the trips that each one reports. */
function play(...messages: { trucks: Truck[]; now?: number; isReconnected?: boolean }[]): number[][] {
  let running: Running = new Map();
  return messages.map(({ trucks, now = 0, isReconnected = false }) => {
    const found = findArrivals(running, trucks, now, isReconnected);
    running = found.running;
    return found.arrivals.map((a) => a.trip.id);
  });
}

describe('finished trips', () => {
  it('are reported once, also when the truck goes on by itself', () => {
    expect(play({ trucks: [on(1, 10)] }, { trucks: [on(1, 10)] }, { trucks: [on(1, 11)] }, { trucks: [on(1, 11)] }, { trucks: [parked(1)] }, { trucks: [parked(1)] }))
      .toEqual([[], [], [10], [], [11], []]);
  });

  it('belong to the truck in the message, because later messages have only changes', () => {
    expect(play({ trucks: [on(1, 10), on(2, 20)] }, { trucks: [parked(2)] }, { trucks: [parked(1)] })).toEqual([[], [20], [10]]);
  });

  it('say what the truck does now', () => {
    const { arrivals } = findArrivals(new Map([[1, on(1, 10).trip!]]), [on(1, 11)], 0, false);
    expect(arrivals).toEqual([{ trip: on(1, 10).trip, truck: on(1, 11) }]);
  });

  it('are not reported again after the page was loaded', () => {
    expect(play({ trucks: [parked(1), on(2, 20)] })).toEqual([[]]);
  });

  it('are news after a lost connection only if they have just happened', () => {
    const before = { trucks: [on(1, 10, 5 * minute), on(2, 20, 60 * minute)] };
    expect(play(before, { trucks: [parked(1), parked(2)], now: 60 * minute + 1000, isReconnected: true })).toEqual([[], [20]]);
    // The old one is forgotten, so it does not come up later either.
    expect(play(before, { trucks: [parked(1), parked(2)], now: 90 * minute, isReconnected: true }, { trucks: [parked(1), parked(2)] })).toEqual([[], [], []]);
  });

  it('are over at a stop, but not reported when the player ends one in a city', () => {
    const waits = { id: 1, cityId: null, trip: null, at: { load: null } } as unknown as Truck;
    expect(play({ trucks: [on(1, 10, 5 * minute)] }, { trucks: [waits], now: 5 * minute })).toEqual([[], [10]]);
    expect(play({ trucks: [on(1, 10, 5 * minute)] }, { trucks: [parked(1)], now: minute })).toEqual([[], []]);
    // With a load, the same trip goes on later and arrives once more.
    expect(play({ trucks: [on(1, 10, 5 * minute)] }, { trucks: [waits], now: 5 * minute }, { trucks: [on(1, 10, 9 * minute)], now: 6 * minute }, { trucks: [parked(1)], now: 9 * minute })).toEqual([[], [10], [], [10]]);
  });
});
