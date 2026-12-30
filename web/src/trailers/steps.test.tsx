import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getQuote, type Leg, type Segment, type Trailer, type Truck } from '../api';
import { bestTruck, fitOf } from '../fleet';
import { formatAddress, parseAddress } from '../address';
import { isFetching } from '../legs';
import { Steps, stepsOf } from './Steps';

const leg = (fromPlace: string, toPlace: string, meters: number, loaded = false): Leg => ({ fromPlace, toPlace, routeId: `${fromPlace}-${toPlace}`, meters, loaded });
/** Drives to the trailer, changes, drives to the load, and takes it to its customer. */
const legs = [leg('prague-1', 'dresden-1', 163_000), leg('dresden-1', 'prague-2', 160_000), leg('prague-2', 'brno-1', 210_000, true)];
const segments = ([['drive', 0], ['swap', 0], ['drive', 1], ['load', 2], ['drive', 2], ['unload', 2]] as const).map(([kind, leg], i): Segment => ({ kind, leg, startsAt: i * 10, endsAt: (i + 1) * 10, driveFrom: 0, driveTo: 10 }));

describe('fetching a trailer', () => {
  it('is one step after the other, each with the time when it is done', () => {
    expect(stepsOf(legs, segments).map((s) => [s.kind, s.leg, s.at])).toEqual([['empty', 0, 10], ['swap', 0, 20], ['empty', 1, 30], ['loaded', 2, 60]]);
    expect(stepsOf(legs.slice(0, 1), segments.slice(0, 2)).map((s) => s.kind)).toEqual(['empty', 'swap']);
    const html = renderToStaticMarkup(<Steps quote={{ legs, segments, trailer: { id: 1, number: 1, kind: 'curtain', takes: false, leaves: null }, fetches: { id: 2, number: 2, kind: 'tipper', city: 'dresden', after: 0 } }} load={{ cargo: 'coal', tonnes: 22 }} />);
    expect(html).toMatch(/Changes to tipper 2.*Normal trailer 1 stays there.*Drives empty to the load.*Coal, 22 t/);
  });

  it('needs no explanation when the trailer is changed at the start', () => {
    expect(stepsOf(legs, [{ ...segments[1]!, startsAt: 0 }, ...segments.slice(2)])).toEqual([]);
    expect(stepsOf(legs, segments.filter((s) => s.kind !== 'swap'))).toEqual([]);
  });

  it('is still the way to the load on the second empty drive', () => {
    expect([5, 15, 25, 35, 45].map((now) => isFetching({ legs, segments }, now))).toEqual([true, true, true, false, false]);
    expect(isFetching({ legs: legs.slice(0, 1), segments: segments.slice(0, 2) }, 5)).toBe(false);
  });

  it('is in the address and in the order', async () => {
    expect(formatAddress(parseAddress('/freight/12?truck=3&fetch=7'))).toBe('/freight/12?truck=3&fetch=7');
    const sent: unknown[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response('{}'); }) as typeof fetch;
    await getQuote(1, { to: 'dresden', fetch: { id: 7 } as Trailer });
    globalThis.fetch = real;
    expect(sent).toEqual([{ truckId: 1, fetch: 7, next: false }]);
  });
});

it('sends a truck for a trailer, and never a van', () => {
  const vehicle = (id: number, type: 'truck' | 'van') => ({ id, type, cityId: 'prague', placeId: null, trip: null, next: null, driver: { id, name: 'Eva', readyAt: 0 } }) as unknown as Truck;
  const order = { to: 'dresden', fetch: { id: 7, cityId: 'dresden' } as Trailer };
  expect(bestTruck([vehicle(1, 'van'), vehicle(2, 'truck')], order)?.id).toBe(2);
  expect(fitOf(vehicle(1, 'van'), order)).toEqual({ kind: 'wrongType', needs: 'truck' });
});
