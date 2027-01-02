import { beforeAll, describe, expect, it } from 'vitest';
import air from '../dev/air-2.json';
import rail from '../dev/rail-2.json';
import river from '../dev/river-2.json';
import type { LngLat } from '../map/style';
import { flightOf, heightAt } from './flight';
import { loadGround, placeOf, secondTrackAt, taxiOf, wayOutOf, wayWith } from './ground';
import places from './places.json';
import { placeAt, type Way, wayOf } from './way';

const wayIn = (d: { points: number[][]; meters: number }): Way => wayOf(d.points as LngLat[], d.meters);
const ways: Record<string, Way> = { 'rail-2': wayIn(rail), 'air-2': wayIn(air), 'river-2': wayIn(river) };
const metres = ([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]) => Math.hypot((bx - ax) * Math.cos((ay * Math.PI) / 180) * 111_320, (by - ay) * 110_574);
interface Entry { id: string; line: string; kind: string; stop?: string; at?: number; from?: number; to?: number; stand?: number; runway?: string; points?: number[][] }
const of = (line: string, ...kinds: string[]) => (places.ways as Entry[]).filter((w) => w.line === line && kinds.includes(w.kind));
/** Goes along a part of a way and tells the longest jump between two places that are 5 m apart. */
const jump = (way: Way, from: number, to: number) => { let most = 0; for (let m = from, last = placeAt(way, m); m <= to; m += 5) { const now = placeAt(way, m); most = Math.max(most, metres(last, now)); last = now; } return most; };

beforeAll(loadGround);
describe('the lines to Vienna, Munich and Bratislava', () => {
  it('have as many metres as the server thinks', () => {
    for (const [id, { points, meters }] of Object.entries(ways)) {
      const long = points.slice(1).reduce((sum, p, i) => sum + metres(points[i]!, p), 0);
      expect(Math.abs(long / meters - 1), id).toBeLessThan(0.01);
    }
  });
  it('have side tracks and terminals that a train reaches without a jump', () => {
    const line = ways['rail-2']!;
    for (const { id, from, to } of of('rail-2', 'side')) expect(jump(wayWith(line, [id]), from! - 60, to! + 60), id).toBeLessThan(12);
    for (const { id, stop } of of('rail-2', 'track')) {
      const way = wayWith(line, [id]);
      const isFirst = stop === 'nuremberg-hafen';
      expect(jump(way, isFirst ? 0 : line.meters - 1200, isFirst ? 1200 : line.meters), id).toBeLessThan(12);
      // Only its own end of the line is another one.
      const other = isFirst ? line.meters - 300 : 300;
      expect(metres(placeAt(way, other), placeAt(line, other)), id).toBeLessThan(0.6);
    }
  });
  it('have a second track of their own', () => {
    for (let m = 0; m < 520_000; m += 50) expect(Math.abs(secondTrackAt(m + 10, 'rail-2') - secondTrackAt(m, 'rail-2'))).toBeLessThan(0.6);
    // In Germany trains drive on the right, and in this part of Austria on the left.
    expect([secondTrackAt(60_000, 'rail-2'), secondTrackAt(200_000, 'rail-2')].map(Math.sign)).toEqual([1, -1]);
  });
  it('have a waiting place on both sides of each lock, beside the way of the others', () => {
    const line = ways['river-2']!;
    const locks = of('river-2', 'lock');
    expect(locks).toHaveLength(7);
    for (const { id, at } of locks) {
      const [down, up] = ['down', 'up'].map((side) => placeOf(id.replace('lock', 'wait') + `-${side}`)!);
      expect(down!.at!).toBeLessThan(at! - 400);
      expect(up!.at!).toBeGreaterThan(at! + 400);
      for (const p of [down!, up!]) { const way = wayWith(line, [p.id]); expect(metres(placeAt(way, p.at!), placeAt(line, p.at!)), p.id).toBeCloseTo(30, -1); expect(jump(way, p.at! - 500, p.at! + 500), p.id).toBeLessThan(9); }
    }
  });
  it('have taxiways between every stand and both runways', () => {
    const line = ways['air-2']!;
    for (const { id, kind, at, points } of of('air-2', 'out', 'in')) {
      const taxi = taxiOf(id)!;
      expect(taxi.points.length, id).toBeGreaterThan(5);
      // The usual ones meet the line where the server thinks.
      if (at !== undefined) expect(metres(placeAt(line, at), (kind === 'out' ? points!.at(-1) : points![0]) as LngLat), id).toBeLessThan(45);
    }
    for (const stop of ['berlin-airport', 'munich-airport', 'leipzig-airport']) expect(wayOutOf(stop), stop).not.toBeNull();
  });
  it.each(['berlin-b', 'munich-b'])('have a soft curve to the other runway: %s', (id) => {
    const line = ways['air-2']!;
    const { points, joins } = placeOf(id)!;
    const isBerlin = id === 'berlin-b';
    const [up, meets] = [points![0]!, points!.at(-1)!];
    const where = isBerlin ? joins! : line.meters - joins!;
    expect(metres(meets, placeAt(line, where))).toBeLessThan(40);
    const part = isBerlin ? { startsAt: 0, endsAt: 1000, fromMeters: 0, toMeters: joins!, off: { from: up, to: meets, runway: id } } : { startsAt: 0, endsAt: 1000, fromMeters: line.meters - joins!, toMeters: line.meters, off: { from: meets, to: up, runway: id } };
    const at = (now: number) => { const f = flightOf([part, { startsAt: 1000, endsAt: 2000, fromMeters: where, toMeters: where + 1 }], line, false, now); return placeAt(f.way, f.meters); };
    for (let t = 5, last = at(0); t < 1000; t += 5) { const now = at(t); expect(metres(last, now), String(t)).toBeLessThan(260); last = now; }
    expect(heightAt(flightOf([part], line, false, isBerlin ? 0 : 999).way, flightOf([part], line, false, isBerlin ? 0 : 999).meters)).toBeLessThan(30);
  });
});
