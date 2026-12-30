import { afterEach, expect, it, vi } from 'vitest';
import { bookNext, type Freight, getNextFuel, getQuote, NoTrailer, Outdated, Refused, request, sendTruck, setFuel, Unknown } from './api';

afterEach(() => vi.unstubAllGlobals());

const refused = async (body: unknown) => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status: 409 }));
  return request('/api/trips', {}).catch((e: unknown) => e);
};

it('tells apart why the server refuses a trip', async () => {
  const lacks = await refused({ error: 'This needs a tipper. The nearest one is in Opole.', noTrailer: { kind: 'tipper', city: 'opole' } });
  expect(lacks).toBeInstanceOf(NoTrailer);
  expect(lacks).toMatchObject({ kind: 'tipper', city: 'opole', message: 'This needs a tipper. The nearest one is in Opole.' });
  expect(await refused({ error: 'something else', newPlan: true })).toBeInstanceOf(Outdated);
  // An older server only says it.
  expect(await refused({ error: 'the plan of this vehicle has just changed, look at it again' })).toBeInstanceOf(Outdated);
  const gone = await refused({ error: 'this freight is gone' });
  expect(gone).toBeInstanceOf(Refused);
  expect(gone).not.toBeInstanceOf(Outdated);
  vi.stubGlobal('fetch', async () => new Response('404 page not found', { status: 404 }));
  expect(await request('/api/closures').catch((e: unknown) => e)).toBeInstanceOf(Unknown);
});

it('sends where to fill up only if the player has chosen it, because an older server does not know it', async () => {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => { sent.push([path, JSON.parse(String(init.body))]); return new Response('{}'); });
  const freight = { id: 12 } as Freight;
  const fuel = { at: 'n1026517289', amount: 'needed' } as const;
  await getQuote(3, { freight });
  await getQuote(3, { freight, fuel });
  await getQuote(3, { freight, service: true });
  await sendTruck(3, { to: 'kiel', fuel }, 'k');
  await bookNext(3, 12, 'port', 'k');
  await bookNext(3, 12, 'port', 'k', undefined, { fuel, service: false });
  await setFuel(3, 12, null, 'k');
  expect(sent).toEqual([
    ['/api/quotes', { truckId: 3, freightId: 12, next: false }], ['/api/quotes', { truckId: 3, freightId: 12, fuel, next: false }], ['/api/quotes', { truckId: 3, freightId: 12, service: true, next: false }], ['/api/trips', { truckId: 3, to: 'kiel', fuel, key: 'k' }],
    ['/api/bookings', { truckId: 3, freightId: 12, start: 'port', key: 'k' }], ['/api/bookings', { truckId: 3, freightId: 12, start: 'port', key: 'k', fuel, service: false }], ['/api/trucks/3/fuel', { freightId: 12, fuel: null, key: 'k' }],
  ]);
});

it('asks for the places of one booked load', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => { asked.push(path); return new Response('{"fuel": {"options": []}}'); });
  expect(await getNextFuel(7, 812)).toEqual({ fuel: { options: [] } });
  expect(asked).toEqual(['/api/trucks/7/fuel?freightId=812']);
});
