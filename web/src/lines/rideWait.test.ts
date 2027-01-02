import { MeshBasicMaterial } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plainLook } from '../garage/carriers/look';
import type { TrainOnLand } from '../map/land';
import { Helpers, pauses } from '../map3d/helpers';
import { OwnTrains, type Rails } from '../map3d/ownTrains';
import { within } from '../map3d/plans';
import type { Answer, Order } from '../map3d/worker';
import { MapFile } from '../ride/mapFile';
import { noWait, patience, waitOn } from './rideWait';
import { wayOf } from './way';

// Whoever rides along must never look at "Preparing the ride" for ever. Each of these has been a reason for that, or could be one.

describe('a wait without an end', () => {
  const run = (ms: number, from = noWait, isHidden = false, step = 120) => { let wait = { ...from, renews: false }; let renewed = 0; for (let t = 0; t < ms; t += step) { wait = waitOn(wait, step, isHidden); if (wait.renews) renewed++; } return { ...wait, renewed }; };
  it('begins again once by itself, and then says so', () => {
    expect(run(patience - 200)).toMatchObject({ renewed: 0, isLost: false });
    expect(run(patience + 200)).toMatchObject({ renewed: 1, isLost: false });
    expect(run(patience * 2 - 400)).toMatchObject({ renewed: 1, isLost: false });
    expect(run(patience * 2 + 400)).toMatchObject({ renewed: 1, isLost: true });
    expect(run(patience * 9)).toMatchObject({ renewed: 1, isLost: true });
  });
  it('does not count the time in which nobody could see the page', () => {
    expect(run(patience * 5, noWait, true)).toMatchObject({ waited: 0, renewed: 0, isLost: false });
    // The phone was locked for an hour.
    expect(waitOn(noWait, 3_600_000, false)).toMatchObject({ waited: 1000, renews: false });
  });
});

describe('the file of the map', () => {
  it('is opened again after a failure, because its library never forgets one', async () => {
    let [opened, isDown] = [0, true];
    // The library keeps the first answer about the file, as pmtiles does.
    const file = new MapFile(() => { opened++; const head = isDown ? Promise.reject(new Error('502')) : Promise.resolve(); head.catch(() => {}); return { getZxy: async () => { await head; return { data: new ArrayBuffer(3) }; } }; });
    await expect(file.getZxy(12, 1, 1)).rejects.toThrow('502');
    isDown = false;
    expect((await file.getZxy(12, 1, 1))?.data.byteLength).toBe(3);
    await file.getZxy(12, 1, 2);
    expect(opened).toBe(2);
  });
  it('is opened only once for questions that fail together', async () => {
    let opened = 0;
    const file = new MapFile(() => { opened++; return { getZxy: () => Promise.reject(new Error('gone')) }; });
    await Promise.allSettled([1, 2, 3].map((x) => file.getZxy(12, x, 1)));
    expect(opened).toBe(1);
  });
});

it('the disk may say nothing at all', async () => {
  await expect(within(new Promise(() => {}), 10)).rejects.toThrow('does not answer');
  await expect(within(Promise.resolve(4), 1000)).resolves.toBe(4);
});

describe('a worker that dies', () => {
  class Fake { told: Order[] = []; isOver = false; onmessage: ((e: { data: Answer }) => void) | null = null; onerror: ((e: Event) => void) | null = null; postMessage(o: Order) { this.told.push(o); } terminate() { this.isOver = true; } die() { this.onerror?.(new Event('error')); } }
  const begin = { do: 'begin', map: '', heights: '', size: 1, isByCard: false, season: 'summer' } as const;
  const order = { do: 'plan', key: 'plan 1 1', x: 1, y: 1 } as const;
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const setUp = (count = 2) => { const made: Fake[] = []; const [answers, lost]: [Answer[], number[]] = [[], []]; const all = new Helpers(count, () => { const w = new Fake(); made.push(w); return w as unknown as Worker; }, (a) => answers.push(a), () => lost.push(1)); return { all, made, answers, lost }; };

  it('gets a new one in its place that knows everything, and its orders are given again', () => {
    const { all, made, answers, lost } = setUp();
    all.tellAll(begin); all.tellAll({ do: 'spots', spots: [] }); all.tell(1, order);
    made[1]!.die();
    expect([made[1]!.isOver, made.length, lost.length]).toEqual([true, 2, 0]);
    vi.advanceTimersByTime(pauses[0]!);
    expect([made.length, lost.length]).toEqual([3, 1]);
    expect(made[2]!.told.map((o) => o.do)).toEqual(['begin', 'spots']);
    all.tell(3, order);
    expect(made[2]!.told.at(-1)).toEqual(order);
    made[2]!.onmessage!({ data: { did: 'planned', key: 'plan 1 1' } });
    expect(answers).toHaveLength(1);
  });
  it('is not replaced for ever, and never after the map is gone', () => {
    const { all, made } = setUp(1);
    for (let i = 0; i < 9; i++) { made.at(-1)!.die(); vi.advanceTimersByTime(60_000); }
    expect(made).toHaveLength(1 + pauses.length);
    const other = setUp(1);
    other.made[0]!.die(); other.all.dispose(); vi.advanceTimersByTime(60_000);
    expect(other.made).toHaveLength(1);
    void all;
  });
});

describe('something that is quicker than its land', () => {
  const boat = (id: number): TrainOnLand => ({ id, kind: 'boat', way: wayOf([[11.68, 52.2], [11.8, 52.3]], 14_000), head: () => 4000, isBack: false, look: plainLook.boat, loads: [] });
  const rails = (more: Partial<Rails>): Rails => ({ toLand: ([lon, lat]) => ({ x: lon * 68_000, z: -lat * 111_000 }), heightAt: () => null, deckAt: () => null, base: { x: 0, z: 0 }, middle: { x: 11.7 * 68_000, z: -52.2 * 111_000 }, high: 100, eye: { x: 0, y: 0, z: 0 }, lamps: 0, berthAt: () => null, seconds: 0.1, ...more });
  it('gets its seat also where nobody knows the height of the land, and the real height as soon as it is there', () => {
    const own = new OwnTrains(new MeshBasicMaterial());
    own.ridden = 'boat 3';
    own.show([boat(3)], rails({}));
    expect(own.place).toBeNull();
    own.show([boat(3)], rails({ unknown: 40 }));
    expect(own.place?.elements[13]).toBeGreaterThan(38);
    for (let i = 0; i < 60; i++) own.show([boat(3)], rails({ unknown: 40, heightAt: () => 55, seconds: 1 }));
    expect(own.place?.elements[13]).toBeGreaterThan(53);
    // Only who is ridden. All others wait for their land.
    own.ridden = 'boat 4';
    own.show([boat(3)], rails({ unknown: 40 }));
    expect(own.place).toBeNull();
  }, 30_000); // it builds a whole boat
});
