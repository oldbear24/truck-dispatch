// Only for development: answers as in section 7 of the fuel contract, on top of those of a server from before fuel. main.tsx loads it
// with `VITE_FAKE_FUEL=1 npm run dev`, and it never gets into a build. The numbers are made up, but they fit together.
import type { Closure, DriverMessage, FuelChoice, FuelOption, FuelPrices, Heard, Leg, NextLoad, Quote, RoutePoint, Segment, Stop, Trip, TripFuel, TripReport, Truck, VehicleType, World } from '../api';

const real = window.fetch.bind(window);
const minute = 60_000;
const usual = 150;
const countries: Record<string, number> = { DE: 113, CZ: 97, PL: 87, SK: 98, AT: 108 };
const kinds: Record<Stop['kind'] | 'city', number> = { services: 106, rest_area: 106, parking: 100, fuel: 98, city: 101 };

/** Always the same number from 0 to 1 for a text. */
function chance(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}

let world: World | null = null;
let stops: Stop[] = [];
let companyId = 0;
let closures: Closure[] = [];
let closureVersion = 1;
const routes = new Map<string, RoutePoint[]>();
const choices = new Map<string, FuelChoice | null>();
const percents: Record<string, number> = { fuelGermany: 113, fuelCzechia: 97, fuelPoland: 87, fuelSlovakia: 98, fuelAustria: 108 };
let answered = false;

const clockNow = () => Date.now();
const day = (add = 0) => Math.floor((world!.epoch + (clockNow() - world!.epoch) * world!.speed) / 86_400_000) + add;
const midnight = () => world!.epoch + (((day() + 1) * 86_400_000 - world!.epoch) / world!.speed);
const nearest = (s: { lon: number; lat: number }) => world!.cities.reduce((a, b) => (Math.hypot(a.lon - s.lon, a.lat - s.lat) < Math.hypot(b.lon - s.lon, b.lat - s.lat) ? a : b));
const priceOf = (id: string, country: string, kind: Stop['kind'] | 'city', add = 0) =>
  Math.round(usual * (countries[country] ?? 100) / 100 * (kinds[kind] / 100) * (0.97 + 0.06 * chance(id)) * (1 + 0.06 * Math.sin((day(add) + 9 * chance(country)) / 2)));
const cityPrice = (id: string, add = 0) => priceOf(id, world!.cities.find((c) => c.id === id)?.country ?? 'CZ', 'city', add);
const stopPrice = (s: Stop) => priceOf(s.id, nearest(s).country, s.kind);

const prices = (): FuelPrices => ({
  day: day(), until: midnight(), usual,
  cities: Object.fromEntries(world!.cities.map((c) => [c.id, { price: cityPrice(c.id), before: cityPrice(c.id, -1) }])),
  stations: Object.fromEntries(stops.filter((s) => s.fuel).map((s) => [s.id, stopPrice(s)])),
});

/** Fuel stations right at the road of a leg, with the driving time to them. */
function atRoad(leg: Leg): { stop: Stop; driven: number }[] {
  const road = routes.get(leg.routeId);
  if (!road) return [];
  return stops.filter((s) => s.fuel && !closures.some((c) => c.stop.id === s.id)).flatMap((stop) => {
    const p = road.find(([lon, lat]) => Math.abs(lat - stop.lat) < 0.004 && Math.abs(lon - stop.lon) < 0.006);
    return p ? [{ stop, driven: p[2] }] : [];
  }).sort((a, b) => a.driven - b.driven);
}

interface Plan { legs: Leg[]; segments?: Segment[]; meters: number; arrivesAt: number; dueAt?: number | null }
const cityOfPlace = (id: string | null | undefined) => world!.cities.find((c) => c.places.some((p) => p.id === id))?.id ?? null;

function fuelFor(plan: Plan, type: VehicleType, seed: string, choice: FuelChoice | null | undefined, dueAt: number | null): NonNullable<Quote['fuel']> & { leg: number; driven: number | null } {
  const [tank, reserve] = type === 'van' ? [80, 8] : [600, 60];
  const start = Math.round(tank * (0.15 + 0.75 * chance(`tank ${seed}`)));
  const burns = Math.max(1, Math.round((plan.meters / 100_000) * (type === 'van' ? 9 : 30)));
  const needed = Math.max(0, burns + reserve - start);
  const city = cityOfPlace(plan.legs[0]?.fromPlace) ?? world!.cities[0]!.id;
  const arrivesAt = plan.arrivesAt + ((type === 'van' ? 5 : 10) * minute) / world!.speed;
  const isLate = dueAt === null ? null : arrivesAt > dueAt;
  const option = (at: string, stop: Stop | null, price: number, full: number): FuelOption =>
    ({ at, city: stop ? null : city, stop, price, arrivesAt, isLate, full: { litres: full, saves: full * (usual - price) }, needed: { litres: needed, saves: needed * (usual - price) } });
  const found = plan.legs.flatMap((l, leg) => atRoad(l).map((s) => ({ ...s, leg })));
  const step = Math.max(1, Math.ceil(found.length / 11));
  const onRoad = found.filter((_, i) => i % step === 0);
  const before = (leg: number) => plan.legs.slice(0, leg).reduce((sum, l) => sum + l.meters, 0);
  const options = [option('city', null, cityPrice(city), tank - start), ...onRoad.map(({ stop, leg, driven }) => {
    const share = (before(leg) + plan.legs[leg]!.meters * (driven / (routes.get(plan.legs[leg]!.routeId)!.at(-1)![2] || 1))) / plan.meters;
    return option(stop.id, stop, stopPrice(stop), Math.round(tank - start + burns * share));
  })];
  const canSkip = start >= burns;
  const best = options.toSorted((a, b) => a.price - b.price)[0]!;
  const suggested = needed === 0 ? null : best.at;
  const at = choice?.at ?? suggested ?? 'none';
  const picked = options.find((o) => o.at === at);
  const amount = choice?.amount ?? 'full';
  const litres = picked?.[amount].litres ?? 0;
  const spot = onRoad.find((s) => s.stop.id === at);
  const missing = Math.max(0, burns - start - litres);
  const price = Math.round(picked && burns > 0 ? (148 * start + picked.price * litres) / (start + litres) : 148);
  const stop: TripFuel['stop'] = picked && litres > 0 ? { at, city: picked.city, stop: picked.stop, price: picked.price, litres, amount } : null;
  return { start, burns, end: Math.max(0, start + litres - burns), tank, price, stop, extra: missing > 0 ? { litres: missing, price: Math.round(usual * 1.15) } : null, chosen: choice != null, options, canSkip, suggested, leg: spot?.leg ?? 0, driven: spot?.driven ?? null };
}

/** Puts the stage into a plan, and everything after it comes later. */
function withStage(segments: Segment[], type: VehicleType, { stop, leg, driven }: ReturnType<typeof fuelFor>): Segment[] {
  if (!stop || !segments.length) return segments;
  const takes = ((type === 'van' ? 5 : 10) * minute) / world!.speed;
  const later = (s: Segment): Segment => ({ ...s, startsAt: s.startsAt + takes, endsAt: s.endsAt + takes });
  const at = driven === null ? (segments[0]!.kind === 'swap' ? 1 : 0) : segments.findIndex((s) => s.leg === leg && s.kind === 'drive' && s.detour == null && s.driveFrom <= driven && s.driveTo >= driven);
  if (at < 0) return segments;
  const s = segments[at]!;
  const pump = (startsAt: number, drive: number): Segment => ({ kind: 'refuel', leg, startsAt, endsAt: startsAt + takes, driveFrom: drive, driveTo: drive, stop: stop.stop });
  if (driven === null) return [...segments.slice(0, at), pump(s.startsAt, 0), ...segments.slice(at).map(later)];
  const middle = s.startsAt + (s.endsAt - s.startsAt) * ((driven - s.driveFrom) / (s.driveTo - s.driveFrom || 1));
  return [...segments.slice(0, at), { ...s, endsAt: middle, driveTo: driven }, pump(middle, driven), later({ ...s, startsAt: middle, driveFrom: driven }), ...segments.slice(at + 1).map(later)];
}

/** Adds fuel to a plan. */
function filled<T extends Plan>(plan: T, type: VehicleType, seed: string, choice: FuelChoice | null | undefined, dueAt: number | null, hasOptions = false): T {
  const all = fuelFor(plan, type, seed, choice, dueAt);
  const { options, canSkip, suggested, leg: _, driven: __, ...fuel } = all;
  const segments = withStage(plan.segments ?? [], type, all);
  const takes = segments.length ? segments.at(-1)!.endsAt - plan.segments!.at(-1)!.endsAt : 0;
  return { ...plan, ...(plan.segments && { segments }), arrivesAt: plan.arrivesAt + takes, fuel: { ...fuel, ...(hasOptions && { options, canSkip, suggested }) } };
}

const known = new Map<number, Truck>();
function truckWithFuel(t: Truck): Truck {
  known.set(t.id, t);
  if (t.companyId !== companyId) return { ...t, fuel: null };
  const [tank, seed] = [t.type === 'van' ? 80 : 600, String(t.id)];
  const next = <N extends NextLoad | null | undefined>(n: N): N => n && filled(n, t.type, `${seed} ${n.freightId}`, choices.get(`next ${n.freightId}`), n.dueAt);
  const trip = t.trip && filled<Trip>(t.trip, t.type, seed, choices.get(`now ${t.id}`), t.trip.dueAt);
  return { ...t, fuel: { litres: Math.round(tank * (0.15 + 0.75 * chance(`tank ${seed}`))), tank, price: 146 }, trip, next: next(t.next), afterNext: next(t.afterNext) };
}

/** Two hours of the game. */
const untilOf = (heardAt: number) => heardAt + (120 * minute) / world!.speed;
const radio = (): Heard[] => {
  const at = stops[Math.floor(chance('radio') * stops.length)];
  const other = stops[Math.floor(chance('radio 2') * stops.length)];
  return at && other ? [{ id: 5, kind: 'weight_check', lon: at.lon, lat: at.lat, near: at.near, heardAt: started - 25 * minute, until: untilOf(started - 25 * minute), byOwn: true }, { id: 6, kind: 'weight_check', lon: other.lon, lat: other.lat, near: other.near, heardAt: started - 4 * minute, until: untilOf(started - 4 * minute), byOwn: false }] : [];
};
const started = clockNow();

function messages(): DriverMessage[] {
  const truck = [...known.values()].find((t) => t.companyId === companyId && t.type === 'truck');
  if (!truck) return [];
  const base = { truckId: truck.id, truckName: truck.name, driver: { id: 1, name: 'Marta', face: 4, age: 52 }, fine: null, hasWay: false, isRead: false };
  const option = (id: 'wait' | 'around', later: number, profit: number) => ({ id, price: 0, arrivesAt: started + later * minute, isLate: false, profit });
  return [
    { ...base, id: 9_000_002, at: started - 2 * minute, kind: 'radio', cause: 'weight_check', text: 'Somebody on the radio says that the police stands near Niemodlin with a scale. We have a little more on board than we should. Do I drive on, or go around?', near: 'Niemodlin',
      isOpen: !answered, until: started + 20 * minute, options: answered ? [] : [option('wait', 95, 41_200), option('around', 128, 33_900)], hasWay: true, answer: answered ? 'around' : null },
    { ...base, id: 9_000_001, at: started - 40 * minute, kind: 'closed', cause: 'power_cut', text: 'The car park where I wanted to sleep is dark, and the coffee machine, too. I take the next one.', near: 'Nossen', isOpen: false, until: started - 40 * minute, options: [], answer: null },
  ];
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
let last: { trucks: Truck[] } & Record<string, unknown> | null = null;
let tell: ((data: unknown) => void) | null = null;
const live = (m: { trucks: Truck[] }) => ({ ...m, trucks: m.trucks.map(truckWithFuel), closures: closureVersion, radio: radio() });
const tellAll = () => { if (last) tell?.({ ...last, now: clockNow(), trucks: [...known.values()] }); };

async function roadsOf(legs: Leg[]): Promise<void> {
  await Promise.all(legs.filter((l) => !routes.has(l.routeId)).map(async (l) => { routes.set(l.routeId, await (await real(`/api/routes/${l.routeId}`)).json()); }));
}

async function prepare(): Promise<void> {
  if (stops.length) return;
  world = await (await real('/api/world')).json();
  const me = await real('/api/me');
  if (!me.ok) return;
  companyId = (await me.json()).company.id;
  stops = await (await real('/api/stops')).json();
  const reasons = ['power_cut', 'burst_pipe', 'building_work', 'no_diesel', 'pump_repair'];
  closures = stops.filter((s) => chance(`closed ${s.id}`) < 0.015).map((stop, i) => {
    const reason = reasons[i % (stop.fuel ? 5 : 3)]!;
    return { id: i + 1, stop, reason, onlyFuel: i % (stop.fuel ? 5 : 3) > 2, startsAt: started - 30 * minute, endsAt: started + (20 + 300 * chance(`until ${stop.id}`)) * minute };
  });
}

async function answer(path: string, init: RequestInit | undefined): Promise<Response | null> {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const pass = (more: object) => real(path, { ...init, body: JSON.stringify(more) });
  await prepare();
  if (!stops.length) return null;
  if (path === '/api/fuel') return json(prices());
  if (path === '/api/closures') return json(closures);
  if (path === '/api/quotes') {
    const { fuel, ...rest } = body;
    const res = await pass(rest);
    if (!res.ok) return res;
    const quote: Quote = await res.json();
    await roadsOf(quote.legs);
    const truck = known.get(rest.truckId);
    const isNew = truck?.trip || rest.next ? `${rest.truckId} ${rest.freightId}` : String(rest.truckId);
    if (fuel && fuel.at !== 'none' && closures.some((c) => c.stop.id === fuel.at)) return json({ error: 'this fuel station is closed now', newPlan: true }, 409);
    const more = filled(quote, truck?.type ?? 'truck', isNew, fuel, quote.penalty > 0 ? 0 : quote.arrivesAt + 200 * minute, true);
    const saved = more.fuel!.stop ? Math.round((more.fuel!.burns * (usual - more.fuel!.price))) : 0;
    if (more.check) more.check = { ...more.check, heard: { near: 'Niemodlin', heardAt: started - 25 * minute } };
    return json({ ...more, costs: { ...more.costs, fuel: more.costs.fuel - saved }, profit: more.profit + saved });
  }
  if (path === '/api/trips' && body) {
    const { fuel, ...rest } = body;
    choices.set(`now ${rest.truckId}`, fuel ?? null);
    return pass(rest);
  }
  if (path === '/api/bookings') {
    const { fuel, ...rest } = body;
    choices.set(`next ${rest.freightId}`, fuel ?? null);
    return pass(rest);
  }
  const asked = /^\/api\/trucks\/(\d+)\/fuel\?freightId=(\d+)$/.exec(path);
  if (asked) {
    const t = known.get(Number(asked[1]));
    const load = [t?.next, t?.afterNext].find((l) => l?.freightId === Number(asked[2]));
    if (!t || !load || t.companyId !== companyId) return json({ error: 'this truck has no such next load' }, 404);
    await roadsOf(load.legs);
    return json({ fuel: filled(load, t.type, `${t.id} ${load.freightId}`, choices.get(`next ${load.freightId}`), load.dueAt, true).fuel });
  }
  if (/^\/api\/trucks\/\d+\/fuel$/.test(path)) {
    choices.set(`next ${body.freightId}`, body.fuel);
    setTimeout(tellAll, 700);
    return json({});
  }
  if (path === '/api/messages') return json([...messages(), ...await (await real(path)).json()]);
  if (/^\/api\/messages\/9\d{6}\/answer$/.test(path)) {
    answered = true;
    return json({});
  }
  if (path === '/api/messages/read' && body.upTo > 9_000_000) return json({});
  if (/^\/api\/trips\/\d+$/.test(path)) {
    const res = await real(path, init);
    if (!res.ok) return res;
    const t: TripReport = await res.json();
    await roadsOf(t.legs);
    return json({ ...t, ...filled({ ...t, arrivesAt: t.arrivedAt }, t.truckType, String(t.id), null, null) });
  }
  if (path === '/api/admin/prices') {
    const names = Object.keys(percents);
    if (body) for (const n of names) if (n in body.changes) percents[n] = body.changes[n] ?? 100;
    const res = await real(path, body && { ...init, body: JSON.stringify({ ...body, changes: Object.fromEntries(Object.entries(body.changes).filter(([n]) => !names.includes(n))) }) });
    const list = res.ok ? await res.json() : [];
    return json([...list, ...names.map((name) => ({ name, unit: 'percent', value: percents[name], default: { fuelGermany: 113, fuelCzechia: 97, fuelPoland: 87, fuelAustria: 108 }[name] ?? 98, min: 70, max: 140 }))]);
  }
  if (path === '/api/admin/closures') {
    if (body) {
      const c = world!.cities.find((x) => x.id === body.city)!;
      const stop = stops.reduce((a, b) => (Math.hypot(a.lon - c.lon, a.lat - c.lat) < Math.hypot(b.lon - c.lon, b.lat - c.lat) ? a : b));
      closures = [{ id: 1000 + closureVersion, stop, reason: body.reason, onlyFuel: ['no_diesel', 'pump_repair'].includes(body.reason), startsAt: clockNow(), endsAt: clockNow() + (body.hours * 60 * minute) / world!.speed }, ...closures];
      closureVersion++;
      tellAll();
    }
    return json({ now: closures.map((c) => ({ ...c, byAdmin: c.id >= 1000 })), reasons: ['power_cut', 'burst_pipe', 'building_work', 'no_diesel', 'pump_repair'] });
  }
  const ends = /^\/api\/admin\/closures\/(\d+)\/end$/.exec(path);
  if (ends) {
    closures = closures.filter((c) => c.id !== Number(ends[1]));
    closureVersion++;
    tellAll();
    return json({});
  }
  return null;
}

export function start(): void {
  window.fetch = async (input, init) => (typeof input === 'string' && input.startsWith('/api/') && await answer(input, init)) || real(input, init);
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if (!String(url).endsWith('/api/live')) return;
      let listener: ((e: MessageEvent) => void) | null = null;
      tell = (m) => listener?.(new MessageEvent('message', { data: JSON.stringify(live(m as { trucks: Truck[] })) }));
      Object.defineProperty(this, 'onmessage', { set: (l: typeof listener) => { listener = l; } });
      this.addEventListener('message', async (e) => {
        const m = JSON.parse(e.data);
        await prepare();
        last = m;
        tell!(m);
        const legs = (m.trucks as Truck[]).filter((t) => t.companyId === companyId).flatMap((t) => [t.trip, t.next, t.afterNext].flatMap((p) => p?.legs ?? []));
        if (legs.some((l) => !routes.has(l.routeId))) roadsOf(legs).then(tellAll, () => {});
      });
    }
  };
}
