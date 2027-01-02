import { beforeAll, describe, expect, it, vi } from 'vitest';
import { spotOf } from '../map/LineSigns';
import type { LngLat } from '../map/style';
import type { Carrier, Line } from './api';
import { flightOf, heightAt } from './flight';
import { loadGround, placeOf, taxiOf, wayWith } from './ground';
import places from './places.json';
import { placeAt, type Way, wayOf } from './way';

vi.hoisted(() => vi.stubGlobal('location', new URL('http://localhost/')));

const far = ([ax, ay]: LngLat, [bx, by]: LngLat) => Math.hypot((bx - ax) * 111_320 * Math.cos((ay * Math.PI) / 180), (by - ay) * 110_574);
const outs = places.ways.filter((w) => w.kind === 'out').map((w) => w.id);
beforeAll(loadGround);

describe('a plane on the ground', () => {
  it('is pushed back, turns round and rolls on without a jump', () => {
    for (const id of outs) {
      const [taxi, place] = [taxiOf(id)!, placeOf(id)!];
      expect(taxi.push, id).toBeGreaterThan(20);
      expect([taxi.metersOf(0), taxi.metersOf(place.meters)].map(Math.round), id).toEqual([0, Math.round(taxi.meters)]);
      for (let m = 0, last = placeAt(taxi, 0); m <= taxi.meters; m += 4) { const now = placeAt(taxi, m); expect(far(last, now), `${id} ${m}`).toBeLessThan(4.6); last = now; }
      expect(far(placeAt(taxi, taxi.meters), place.points!.at(-1)!)).toBeLessThan(1);
    }
  });
  it('never looks the other way from one moment to the next', () => {
    for (const id of outs) {
      const taxi = taxiOf(id)!;
      const nose = (m: number) => {
        const isPushed = m < taxi.push;
        const [low, high] = isPushed ? [0, taxi.push] : [taxi.push, taxi.meters];
        const [a, b] = [placeAt(taxi, Math.max(low, m - 9)), placeAt(taxi, Math.min(high, m + 9))];
        return Math.atan2(b[1] - a[1], (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180)) + (isPushed ? Math.PI : 0);
      };
      for (let m = 2; m < taxi.meters; m += 2) { const turn = nose(m) - nose(m - 2); expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))), `${id} ${m}`).toBeLessThan(0.75); }
    }
  });
  it('stays on the ground, also in the middle of a long way', () => {
    const taxi = taxiOf('vienna-1-out')!;
    for (let m = 0; m < taxi.meters; m += 100) expect(heightAt(taxi, m)).toBe(0);
  });
  it('goes to where the server says', () => {
    const line = wayOf([[14, 50], [16, 48]], 265_000);
    const parts = [{ startsAt: 0, endsAt: 1000, fromMeters: 0, toMeters: 0, ground: { way: 'prague-1-out', from: 0, to: 3514 } }, { startsAt: 1000, endsAt: 2000, fromMeters: 0, toMeters: 0, ground: { way: 'prague-1-out', from: 3514, to: 3514 }, before: 2 }, { startsAt: 2000, endsAt: 9000, fromMeters: 0, toMeters: 265_000 }];
    expect(flightOf(parts, line, false, 500).way.isGround).toBe(true);
    // It waits at the end of the taxiway, and does not circle there.
    expect([flightOf(parts, line, false, 1100), flightOf(parts, line, false, 1900)].map((f) => Math.round(f.way.meters - f.meters))).toEqual([0, 0]);
    expect(flightOf(parts, line, false, 2500).way).toBe(line);
  });
  it('stays on its line with an older server', () => {
    const line = { id: 'air', kind: 'plane', meters: 1000, points: [], stops: [{ id: 'a' }, { id: 'b' }] } as unknown as Line;
    const way: Way = wayOf([[14, 50], [14.01, 50]], 1000);
    const at = (c: Partial<Carrier>) => spotOf({ stop: 'b', trip: null, ...c } as Carrier, line, way, 0);
    expect(at({})).toEqual({ way, meters: 1000, isBack: true });
    expect(at({ stand: 'vienna-2-out' })).toMatchObject({ way: { isGround: true }, meters: 0 });
    expect(at({ stand: 'nowhere' })).toEqual({ way, meters: 1000, isBack: true });
  });
});

describe('a plane that uses the other runway', () => {
  const line = wayOf([[14.24, 50.105], [14.9, 49.7], [16.5, 48.1]], 290_000);
  const curve = () => placeOf('prague-b')!.points!;
  const [up, joins] = [() => curve()[0]!, () => curve().at(-1)!];
  const part = (startsAt: number, endsAt: number, fromMeters: number, toMeters: number, from: LngLat, to: LngLat) => ({ startsAt, endsAt, fromMeters, toMeters, off: { from, to, runway: 'prague-b' } });
  const middle = (): LngLat => [(up()[0] + joins()[0]) / 2, (up()[1] + joins()[1]) / 2];
  const at = (parts: Parameters<typeof flightOf>[0], now: number) => { const f = flightOf(parts, line, false, now); return placeAt(f.way, f.meters); };
  it('flies one curve, and is as far on it as on the metres of the line', () => {
    // It climbs slowly and then goes on much quicker.
    const parts = [part(0, 1000, 0, 12_000, up(), middle()), part(1000, 1600, 12_000, 30_000, middle(), joins()), { startsAt: 1600, endsAt: 90_000, fromMeters: 30_000, toMeters: 290_000 }];
    expect(far(at(parts, 0), up())).toBeLessThan(1);
    const flown = flightOf(parts, line, false, 1000);
    expect(flown.meters / flown.way.meters).toBeCloseTo(0.4, 3);
    expect(far(at(parts, 1599), joins())).toBeLessThan(60);
    for (let t = 2, last = at(parts, 0); t < 1600; t += 2) { const now = at(parts, t); expect(far(last, now), String(t)).toBeLessThan(70); last = now; }
  });
  it('comes down on it and leaves it where its way to the stand begins', () => {
    const leaves = placeOf('prague-b-2-in')!.points![0]!;
    const parts = [{ startsAt: 0, endsAt: 1000, fromMeters: 290_000, toMeters: 30_000 }, part(1000, 4000, 30_000, 0, joins(), up()), { startsAt: 4000, endsAt: 5000, fromMeters: 0, toMeters: 0, ground: { way: 'prague-b-2-in', from: 0, to: 1500 } }];
    expect(far(at(parts, 1000), joins())).toBeLessThan(1);
    const half = flightOf(parts, line, true, 2200);
    expect(half.meters / half.way.meters).toBeCloseTo(0.4, 3);
    expect(far(at(parts, 3999), leaves)).toBeLessThan(20);
    expect(heightAt(flightOf(parts, line, true, 3999).way, flightOf(parts, line, true, 3999).meters)).toBe(0);
  });
  it('does the same at the other end of its line', () => {
    const far35 = wayOf([[14.24, 50.105], [16.57, 48.11]], 290_000);
    const points = placeOf('vienna-b')!.points!;
    const off = { from: points.at(-1)!, to: points[0]!, runway: 'vienna-b' };
    const f = flightOf([{ startsAt: 0, endsAt: 1000, fromMeters: 255_000, toMeters: 290_000, off }], far35, false, 400);
    expect(f.meters / f.way.meters).toBeCloseTo(0.4, 3);
  });
});

describe('a train and a boat that make room', () => {
  const points = Array.from({ length: 400 }, (_, i): LngLat => [14 + i * 0.01, 50]);
  const line = wayOf(points, 285_000);
  it('leave their line at the same metres and come back to it', () => {
    const way = wayWith(line, ['wait-meissen-down']);
    const at = placeOf('wait-meissen-down')!.at!;
    expect(way.meters).toBe(line.meters);
    expect(far(placeAt(way, at), placeAt(line, at))).toBeCloseTo(22, 0);
    for (const m of [at - 430, at + 430, 0, 200_000]) expect(far(placeAt(way, m), placeAt(line, m)), String(m)).toBeLessThan(0.6);
    // To the right of who goes ahead: here it goes to the east, so the bank is in the south.
    expect(placeAt(way, at)[1]).toBeLessThan(50);
    for (let i = 1; i < way.along.length; i++) expect(way.along[i]!).toBeGreaterThanOrEqual(way.along[i - 1]!);
  });
  it('use the real side track of a station', async () => {
    const { readFileSync } = await import('node:fs' as string) as { readFileSync: (path: string, as: string) => string };
    const rail = JSON.parse(readFileSync('../server/internal/lines/rail.json', 'utf8')) as { meters: number; points: LngLat[] };
    const real = wayOf(rail.points, rail.meters);
    for (const { id, from, to } of places.ways.filter((w) => w.kind === 'side' && w.line === 'rail')) {
      const way = wayWith(real, [id]);
      let most = 0;
      for (let m = from! - 60, last = placeAt(way, m); m <= to! + 60; m += 5) { const now = placeAt(way, m); expect(far(last, now), `${id} ${m}`).toBeLessThan(12); last = now; most = Math.max(most, far(now, placeAt(real, m))); }
      expect(most, id).toBeGreaterThan(4);
    }
  });
  it('have tracks beside each other in a terminal', () => {
    const [first, third] = [wayWith(line, ['prague-track-1']), wayWith(line, ['prague-track-3'])];
    expect(first).toBe(line);
    expect(far(placeAt(third, 300), placeAt(line, 300))).toBeCloseTo(9.6, 0);
    expect(far(placeAt(third, 1000), placeAt(line, 1000))).toBeLessThan(0.1);
    expect(far(placeAt(wayWith(line, ['hamburg-track-2']), line.meters - 100), placeAt(line, line.meters - 100))).toBeCloseTo(4.8, 0);
  });
  it('are only worked out once', () => expect(wayWith(line, ['wait-riesa-up'])).toBe(wayWith(line, ['wait-riesa-up', 'wait-riesa-up', 'unknown'])));
});
