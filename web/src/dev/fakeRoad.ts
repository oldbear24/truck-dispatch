// Only for development, with fake.ts: a trailer in another city that a truck can fetch, and trips that can be stopped, on top of a server that knows neither.
import type { Freight, Quote, RoutePoint, Segment, Stop, StopChoice, StopPlan, Trailer, Truck, World } from '../api';
import { reachedAt } from '../progress';

const query = new URLSearchParams(location.search);
type Real = typeof fetch;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const key = 'fake-stopped';
interface Saved { [truck: number]: { stop: Stop; since: number; load: Freight | null } }
const stopped = (): Saved => JSON.parse(localStorage.getItem(key) ?? '{}');
const tipper = (): Trailer => ({ id: 9001, number: 2, kind: 'tipper', cityId: 'dresden', truckId: null, reservedBy: null, isInherited: false, comesWith: null, value: 1_900_000, lease: null, plate: { country: 'DE', text: 'DD KR 734' } });
const cargos = ['coal', 'sand', 'grain'];

/** The live data, with the example trailer and the trucks that stand at the road. */
export function onRoad(m: Record<string, unknown>, companyId: number): Record<string, unknown> {
  const trailers = m.trailers as Trailer[] | undefined;
  const all = stopped();
  return {
    ...m, ...(trailers && !trailers.some((t) => t.kind === 'tipper') && { trailers: [...trailers, tipper()] }),
    trucks: (m.trucks as Truck[]).map((t) => { const at = all[t.id]; return at && t.companyId === companyId ? { ...t, cityId: null, placeId: null, trip: null, next: null, afterNext: null, at } : t; }),
  };
}

/** Of all loads for normal trailers in a city, one becomes a load for the tipper. */
const withTipper = (list: Freight[], home: string) => {
  const one = list.find((f) => f.from === home && f.vehicle === 'truck' && !f.training && f.to !== 'dresden' && f.meters > 80_000);
  return list.map((f) => (f === one ? { ...f, trailer: 'tipper' as const, cargo: cargos[f.id % 3]!, reward: Math.round(f.reward * 1.9) } : f));
};
let market: Freight[] = [];

export async function answerRoad(path: string, init: RequestInit | undefined, body: Record<string, unknown> | null, real: Real, world: World | null, home: string, known: ReadonlyMap<number, Truck>, tellAll: () => void): Promise<Response | null> {
  if (path === '/api/market') {
    market = withTipper(await (await real(path, init)).json(), home);
    return json(market);
  }
  if (path.startsWith('/api/routes/back-')) {
    const road = (await (await real(`/api/routes/${path.slice('/api/routes/back-'.length)}`)).json()) as RoutePoint[];
    const end = road.at(-1)![2];
    return json(road.toReversed().map(([lon, lat, driven]) => [lon, lat, end - driven]));
  }
  const speed = world?.speed ?? 4;
  const inGame = (minutes: number) => (minutes * 60_000) / speed;
  if (path === '/api/quotes' && body) {
    const load = market.find((f) => f.id === body.freightId);
    if (body.fetch === undefined) return load?.trailer === 'tipper' ? json({ error: 'this load needs a tipper, and none stands free in Prague', noTrailer: { kind: 'tipper', city: 'dresden', id: 9001 } }, 409) : null;
    const res = await real(path, { ...init, body: JSON.stringify({ truckId: body.truckId, to: 'dresden', next: false }) });
    if (!res.ok) return res;
    const there = (await res.json()) as Quote;
    const fetches = { id: 9001, number: 2, kind: 'tipper' as const, city: 'dresden', after: 0 };
    const swap: Segment = { kind: 'swap', leg: 0, startsAt: there.arrivesAt, endsAt: there.arrivesAt + inGame(30), driveFrom: there.segments.at(-1)!.driveTo, driveTo: there.segments.at(-1)!.driveTo };
    if (!load) return json({ ...there, segments: [...there.segments, swap], arrivesAt: swap.endsAt, fetches });
    // Back on the same road to the load, and then with it to its customer.
    const [first] = there.legs;
    const segments = [...there.segments, swap];
    let at = swap.endsAt;
    const add = (kind: Segment['kind'], leg: number, long: number, from = 0, to = from) => { segments.push({ kind, leg, startsAt: at, endsAt: at + long, driveFrom: from, driveTo: to }); at += long; };
    const drives = there.segments.filter((s) => s.kind === 'drive');
    const takes = drives.reduce((sum, s) => sum + s.endsAt - s.startsAt, 0);
    const loaded = (load.meters / 68_000) * 60;
    add('drive', 1, takes, 0, takes * speed);
    add('load', 2, inGame(60));
    add('drive', 2, inGame(loaded), 0, loaded * 60_000);
    add('unload', 2, inGame(60), loaded * 60_000);
    const legs = [first!, { fromPlace: first!.toPlace, toPlace: load.fromPlace, routeId: `back-${first!.routeId}`, meters: first!.meters, loaded: false }, { fromPlace: load.fromPlace, toPlace: load.toPlace, routeId: load.routeId!, meters: load.meters, loaded: true }];
    const meters = legs.reduce((sum, l) => sum + l.meters, 0);
    const costs = Object.fromEntries(Object.entries(there.costs).map(([name, cents]) => [name, Math.round((cents * meters) / there.meters)])) as Quote['costs'];
    const late = Math.max(0, at - load.dueAt);
    const penalty = late ? Math.round(load.reward * Math.min(0.5, 0.05 * Math.ceil((late * speed) / 3_600_000))) : 0;
    return json({ ...there, to: load.to, legs, meters, segments, arrivesAt: at, fetches, costs, penalty, income: load.reward - penalty, profit: load.reward - penalty - Object.values(costs).reduce((a, b) => a + b, 0), fuel: null, service: null } satisfies Quote);
  }
  const stop = /^\/api\/trucks\/(\d+)\/stop$/.exec(path);
  if (!stop) return null;
  const truck = known.get(Number(stop[1]))!;
  const plan = await stopPlan(truck, real, world!, inGame);
  if (!body) return json(plan);
  localStorage.setItem(key, JSON.stringify({ ...stopped(), [truck.id]: { stop: plan.stop, since: Date.now(), load: body.choice === 'later' ? { ...truck.trip, fromPlace: null, toPlace: null } : null } }));
  tellAll();
  return json({});
}

/** The next real stop beside the road, as the crow flies. */
async function stopPlan({ name, trip, next }: Truck, real: Real, world: World, inGame: (minutes: number) => number): Promise<StopPlan> {
  const now = Date.now();
  if (!trip) return { why: `${name} is not on a trip.`, stop: null, city: null, stopsAt: now, choices: [] };
  const { leg, driven } = reachedAt(trip.segments, now);
  const road = (await (await real(`/api/routes/${trip.legs[leg]!.routeId}`)).json()) as RoutePoint[];
  const stops = (await (await real('/api/stops')).json()) as Stop[];
  const ahead = road.filter((p) => p[2] > driven + 5 * 60_000);
  for (const [lon, lat, at] of ahead) {
    const found = stops.find((s) => Math.hypot((s.lon - lon) * 0.64, s.lat - lat) < 0.006);
    if (!found) continue;
    const fee = next ? 5000 : 0;
    const load = trip.legs[leg]!.loaded || query.has('loaded');
    const choices: StopChoice[] = load && trip.reward !== null
      ? [{ id: 'later', price: 0, parts: {} }, { id: 'giveUp', price: Math.round(trip.reward * 0.2) + fee, parts: { penalty: Math.round(trip.reward * 0.2), next: fee }, giveUpCity: 'usti', giveUpMeters: 23_400, arrivesAt: now + (at - driven) / world.speed + inGame(95) }]
      : [{ id: 'stop', price: (trip.cargo ? 5000 : 0) + fee, parts: { ...(trip.cargo && { load: 5000 }), next: fee } }];
    return { why: null, stop: found, city: null, stopsAt: now + (at - driven) / world.speed + inGame(2), choices };
  }
  return { why: `There is no place to stop before the end. ${name} arrives soon anyway.`, stop: null, city: null, stopsAt: now, choices: [] };
}
