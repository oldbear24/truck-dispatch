import { afterEach, expect, it, vi } from 'vitest';
import { NoTrailer, Outdated, Refused, request } from './api';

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
});
