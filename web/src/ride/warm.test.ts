import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoutePoint } from '../api';
import { createPath, seenMore, tileOf } from './path';
import { coolRide, nearestSample, takeWarm, warmRide } from './warm';
import type { Answer, Order } from './worker';

const route: RoutePoint[] = Array.from({ length: 60 }, (_, i) => [14 + i * 0.002, 50 + (i % 7) * 0.0002, i * 6000]);
class Fake { told: Order[] = []; isOver = false; onmessage: ((e: { data: Answer }) => void) | null = null; postMessage(o: Order) { this.told.push(structuredClone(o)); } terminate() { this.isOver = true; } }
const warm = (way = route, at: readonly [number, number] = [14.06, 50]) => { const fake = new Fake(); warmRide(way, at, [], 'map', 'heights', () => fake as unknown as Worker); return fake; };
afterEach(() => { coolRide(); vi.useRealTimers(); });

describe('a ride that is begun before anybody clicks', () => {
  it('makes the land around the truck first', () => {
    const fake = warm();
    expect(fake.told.slice(0, 4).map((o) => o.do)).toEqual(['begin', 'road', 'square', 'far']);
    expect(new Set(fake.told.map((o) => JSON.stringify(o))).size).toBe(fake.told.length);
  });
  it('is taken over with everything that it has made, and only once', () => {
    const fake = warm();
    fake.onmessage!({ data: { did: 'failed', order: { do: 'far', key: '0 0' } } as Answer });
    const taken = takeWarm(route.map((p) => [...p] as RoutePoint));
    expect(taken?.worker).toBe(fake);
    expect(taken?.kept).toHaveLength(1);
    expect(takeWarm(route)).toBe(null);
    coolRide();
    expect(fake.isOver).toBe(false); // it belongs to the ride now
  });
  it('is not used for another way, and does not begin again for the same one', () => {
    const fake = warm();
    expect(takeWarm(route.slice(1))).toBe(null);
    const second = warm();
    expect([second.told.length, fake.isOver]).toEqual([0, false]);
    warm(route.slice(2));
    expect(fake.isOver).toBe(true);
  });
  it('ends by itself when nobody clicks', () => {
    vi.useFakeTimers();
    const fake = warm();
    vi.advanceTimersByTime(89_000);
    expect(fake.isOver).toBe(false);
    vi.advanceTimersByTime(2000);
    expect([fake.isOver, takeWarm(route)]).toEqual([true, null]);
  });
  it('finds the place of the truck on its way', () => {
    const path = createPath(route, seenMore);
    const [a] = tileOf([14.06, 50]);
    expect(Math.abs(path.x[nearestSample(path, [14.06, 50])]! - (a - path.frame.left) * path.frame.size)).toBeLessThan(15);
  });
});
