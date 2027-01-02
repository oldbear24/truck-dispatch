import { describe, expect, it } from 'vitest';
import { carrierModels } from '../garage/carriers/look';
import { eyesIn } from '../map3d/seat';
import { waveHeight } from '../sky/waves';
import type { SeaWeather } from './seaApi';
import { atSeaNow, isOnOpenSea, outsideAtSea, shipSizes, windFor } from './shipAtSea';
import type { LinePart } from './way';

const part = (from: number, to: number, fromMeters: number, toMeters: number, phase = 'drive', more: Partial<LinePart> = {}): LinePart => ({ startsAt: from, endsAt: to, fromMeters, toMeters, phase, ...more });
const long = 1_157_000;
const trip = [part(0, 10, 0, 0, 'loading'), part(10, 20, 0, 12_000, 'pilot'), part(20, 100, 12_000, long - 12_000), part(100, 110, long - 12_000, long, 'pilot'), part(110, 120, long, long, 'unloading')];
const weather: SeaWeather = { id: 'middle', sky: 'rain', windKmh: 50, windFrom: 300, waves: 1.6 };

describe('the ride with a ship', () => {
  it('shows the land near both ports, and the open sea between them, in both directions', () => {
    const at = (now: number, parts = trip) => isOnOpenSea(parts, long, now);
    expect([-1, 5, 15, 20, 21, 60, 99, 105, 115, 130].map((t) => at(t))).toEqual([false, false, false, false, true, true, true, false, false, false]);
    const back = trip.map((p) => ({ ...p, fromMeters: long - p.fromMeters, toMeters: long - p.toMeters }));
    expect([5, 15, 60, 105].map((t) => at(t, back))).toEqual([false, false, true, false]);
    expect([isOnOpenSea(undefined, long, 5), isOnOpenSea([], long, 5)]).toEqual([false, false]);
  });
  it('has the waves of the plan', () => {
    for (const waves of [0.12, 0.7, 1.6, 2.8, 4, 5]) expect(waveHeight(windFor(waves))).toBeCloseTo(waves, 6);
    expect([windFor(0), windFor(99)]).toEqual([0, 110]);
    const { wind } = atSeaNow(trip, weather, null, 60);
    expect([waveHeight(wind.kmh), wind.from]).toEqual([expect.closeTo(1.6, 6), 300]);
  });
  it('knows what the ship does in the storm and in the ice', () => {
    const now = (phase: string, more: Partial<LinePart> = {}) => atSeaNow([part(0, 10, 50_000, 60_000, phase, more)], weather, null, 5);
    const stands = { toMeters: 50_000 };
    expect(now('drive')).toMatchObject({ ice: 0, hasBreaker: false, isAtEdge: false, isWaiting: false, smokes: false });
    expect(now('slowInStorm').speed).toBeLessThan(now('drive').speed);
    expect(now('seaStorm', { ...stands, stay: { kind: 'seaStorm', where: 'Gotland' } })).toMatchObject({ speed: 0, isWaiting: true, ice: 0 });
    expect(now('inIce')).toMatchObject({ hasBreaker: false, isAtEdge: false });
    expect(now('inIce').ice).toBeGreaterThan(0);
    expect(now('icebreaker', { ...stands, stay: { kind: 'icebreaker', where: '' } })).toMatchObject({ speed: 0, isAtEdge: true, hasBreaker: false });
    expect(now('behindBreaker')).toMatchObject({ hasBreaker: true, isAtEdge: false });
    expect(now('behindBreaker').ice).toBeGreaterThan(now('inIce').ice);
  });
  it('smokes only as long as the engine is broken', () => {
    const at = (kind: string, goesOnAt: number | null, now: number) => atSeaNow(trip, weather, { kind, at: 50, goesOnAt }, now);
    expect([at('shipEngine', null, 40).smokes, at('shipEngine', null, 60).smokes, at('shipEngine', 70, 60).smokes, at('shipEngine', 70, 80).smokes, at('illPerson', null, 60).smokes]).toEqual([false, true, true, false, false]);
    expect([at('shipEngine', null, 60).speed, at('illPerson', null, 60).speed > 0]).toEqual([0, true]);
  });
  it('has the weather of its water, and not that of the nearest city', () => {
    const base = { season: 'winter', lat: 59, snow: 1, snowfall: 0.8, kind: 'snow', airLuck: [0.2, 0.7] } as const;
    expect(outsideAtSea(base, weather)).toEqual({ season: 'winter', lat: 59, airLuck: [0.2, 0.7], kind: 'rain', rain: 0.7 });
    expect(outsideAtSea(base, undefined)).toBe(base);
  });
  it('knows the size and the bridge of each model', () => {
    for (const model of carrierModels.ship) { expect(shipSizes[model], model).toBeDefined(); expect(eyesIn(model), model).toBeDefined(); }
  });
});
