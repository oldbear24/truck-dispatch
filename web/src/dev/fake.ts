// Only for development: yards as in the yard contract, on top of a server that has none. main.tsx loads it with
// `VITE_FAKE_YARD=1 npm run dev`, and it never gets into a build. The number is how many times faster than in the game they build.
import type { Call, Dispatcher, DriverMessage, Freight, LevelTerms, Plot, PublicYard, RoutePoint, ServiceJob, ServiceTruck, Site, Truck, World, Yard, YardCatalogue, YardOnMap } from '../api';
import { priceOf } from '../yard/decor/rules';
import { type YardSize, yardSizes } from '../yard/plan';
import type { BuildingKind, BuildingLevel } from '../yard/plots';
import { answerCare, withCare } from './fakeCare';

const real = window.fetch.bind(window);
const quick = Number(import.meta.env.VITE_FAKE_YARD) || 1;
const hours = [16, 48, 96];
const terms = (prices: number[], costs: number[], does: Record<string, number>[]): LevelTerms[] => prices.map((price, i) => ({ price: price * 100, hours: hours[i]!, costs: costs[i]! * 100, does: does[i]!, paysBackDays: 120 + 70 * i }));
const buildings: YardCatalogue['buildings'] = {
  workshop: terms([18_000, 35_000, 70_000], [120, 200, 320], [{ fewerBreakdowns: 50, minutes: 60, serviceTrucks: 1 }, { fewerBreakdowns: 60, minutes: 45, serviceTrucks: 1 }, { fewerBreakdowns: 70, minutes: 30, serviceTrucks: 2 }]),
  warehouse: terms([22_000, 45_000, 90_000], [60, 120, 220], [{ earns: 26_000, loads: 1 }, { earns: 56_000, loads: 2 }, { earns: 105_000, loads: 3 }]),
  office: terms([12_000, 28_000, 60_000], [60, 120, 220], [{}, {}, { cities: 3, perLoad: 3500 }]),
  fuel: terms([15_000, 35_000, 70_000], [50, 90, 160], [{ litres: 5000, percentOff: 4, earns: 9000 }, { litres: 15_000, percentOff: 6, earns: 20_000 }, { litres: 40_000, percentOff: 8, earns: 42_000 }]),
  museum: terms([30_000, 80_000, 190_000], [60, 110, 190], [{ stands: 1, earns: 6000 }, { stands: 3, earns: 17_000 }, { stands: 6, earns: 40_000 }]),
  wash: terms([8000, 18_000, 40_000], [30, 60, 110], [{ earns: 9000 }, { earns: 19_000 }, { earns: 38_000 }]),
};
const allows = (levels: number[], stores: number) => Object.fromEntries((['workshop', 'warehouse', 'office', 'fuel', 'wash', 'museum'] as BuildingKind[]).map((kind, i) => [kind, { level: levels[i] as BuildingLevel, count: kind === 'warehouse' ? stores : 1 }])) as YardCatalogue['sizes']['small']['allows'];
const catalogue: YardCatalogue = {
  sizes: {
    small: { plots: 3, truckPlaces: 4, sites: 1, allows: allows([2, 2, 2, 1, 1, 1], 1), grow: { price: 6_000_000, hours: 48 } },
    medium: { plots: 6, truckPlaces: 12, sites: 1, allows: allows([3, 3, 3, 2, 2, 2], 2), grow: { price: 18_000_000, hours: 96 } },
    large: { plots: 10, truckPlaces: 30, sites: 2, allows: allows([3, 3, 3, 3, 3, 3], 6), grow: null },
  },
  buildings, billDays: 7, nextTruck: { price: 145_000, brings: 238_000 }, land: { price: 2_500_000, percentBack: 40, move: 500_000 },
};

const key = 'fake-yards';
const query = new URLSearchParams(location.search);
const free = (size: YardSize): Plot[] => Array.from({ length: catalogue.sizes[size].plots }, (_, i) => ({ plot: i + 1, kind: null, level: 0, site: null, back: null }));
/** What was paid for all finished levels of a building, and for a whole yard. */
const worthOfPlot = ({ kind, level }: Pick<Plot, 'kind' | 'level'>) => (kind ? buildings[kind].slice(0, level).reduce((sum, l) => sum + l.price, 0) : 0);
const worthOf = ({ size, plots }: Yard) => yardSizes.slice(0, yardSizes.indexOf(size)).reduce((sum, s) => sum + (catalogue.sizes[s].grow?.price ?? 0), catalogue.land.price) + plots.reduce((sum, p) => sum + worthOfPlot(p), 0);
const later40 = (cents: number) => [{ amount: Math.round(cents * 0.4), until: null }];
const stopBack = (price: number, startedAt: number) => [{ amount: price, until: startedAt + 600_000 }, { amount: price / 2, until: null }];
interface Saved { yards: Yard[]; spent: number; service: Record<number, boolean>; second: Dispatcher['person']; helpers?: Record<number, { name: string; helpsOthers: boolean; job: ServiceJob | null; done: number }>; taken?: number[]; answered?: boolean }
let saved: Saved | null = JSON.parse(localStorage.getItem(key) ?? 'null');
let world: World | null = null;
let homeCity = '';
let companyId = 0;
let last: Record<string, unknown> | null = null;
let tell: ((m: unknown) => void) | null = null;

const inReal = (hours: number) => (hours * 3_600_000) / (world?.speed ?? 4) / quick;
const newYard = (id: number, city: string, size: YardSize, isHome: boolean): Yard => (
  { id, city, size, isHome, site: null, movePrice: isHome ? 0 : catalogue.land.move, back: null, growsSince: null, growsUntil: null, isAsleep: false, look: {}, owned: {}, plots: free(size), fuel: null, books: { earns: 0, costs: 0, nextAt: 0 } }
);
const begin = (size: YardSize): Saved => ({ yards: [newYard(1, '', size, true)], spent: 0, service: {}, second: null });
const bigger = { small: 'medium', medium: 'large', large: 'large' } as const;

const streets = ['Old Station Road', 'Canal Street', 'Industrial Park North', 'Mill Lane', 'Brickworks Road', 'Ring Road', 'Harbour Way', 'Gravel Pit Road', 'Field Street', 'Gasworks Lane', 'Long Meadow', 'Quarry Road'];
/** Around the middle of a city, always the same ones. The last city of the world has no land, and in each city somebody takes the fifth one just before the player. */
function sitesOf(id: string): Site[] {
  const city = world?.cities.find((c) => c.id === id);
  if (!city) return [];
  return Array.from({ length: 24 }, (_, i): Site => {
    const [turn, far] = [i * 2.4, 0.02 + 0.0045 * i];
    return { id: `${id}-${i + 1}`, name: `${streets[i % 12]}${i > 11 ? ', new part' : ''}`, lon: city.lon + far * 1.5 * Math.cos(turn), lat: city.lat + far * Math.sin(turn), motorwayMinutes: 1 + ((i * 7) % 19) };
  });
}
const isFull = (city: string) => city === world?.cities.at(-1)?.id;
const lost = new Set<string>();
let yardMap = 1;
const freeSites = (city: string) => (isFull(city) ? [] : sitesOf(city).filter((s) => !lost.has(s.id) && !now().yards.some((y) => y.site?.id === s.id) && !others().some((y) => y.site.id === s.id)));
/** The yards of all other companies. */
const others = (): YardOnMap[] => [...new Map([...known.values()].filter((t) => t.companyId !== companyId).map((t) => [t.companyId, t.companyName])).entries()].flatMap(([id, name]) =>
  yardsOf(id).flatMap(({ id: yard, city, size, site }) => (site ? [{ id: yard, companyId: id, name, city, size, site, colours: [['#2f6db4', '#f4f6f7'], ['#b8322a', '#f3e6c3'], ['#3f8f5a', '#1d2730']][id % 3] as [string, string], isBuilding: true }] : [])));
const everyYard = (): YardOnMap[] => [...now().yards.flatMap((y) => (y.site ? [{ id: y.id, companyId, name: 'You', city: y.city, size: y.size, site: y.site, colours: ['#5fa23f', '#f3e6c3'] as [string, string], isBuilding: y.growsUntil !== null || y.plots.some((p) => p.site) }] : [])), ...others()];

// Service trucks. Everybody stands on a straight line from the yard, because there is no route planner here.
const helperNames = ['Helper', 'Wrench', 'Old Reliable'];
const spots = [['flat_tyre', 'camper', 0.35, 0.12, 'Mill Village'], ['battery', 'tractor', -0.2, 0.3, 'Long Meadow'], ['belt', 'motorbike', 0.05, -0.42, 'Quarry Hill']] as const;
/** The road "fake-7-1" leads from the yard 7 to its spot 1. */
function roadOf(id: string): RoutePoint[] {
  const [, yard, spot] = id.split('-').map(Number) as [number, number, number];
  const from = everyYard().find((y) => y.id === yard)?.site;
  const [, , east, north] = spots[spot]!;
  return from ? Array.from({ length: 21 }, (_, i): RoutePoint => [from.lon + (east * i) / 20, from.lat + (north * i) / 20 + 0.02 * Math.sin((i / 20) * Math.PI), i * 2]) : [];
}
const inGame = (minutes: number) => inReal(minutes / 60);
function jobFor(kind: ServiceJob['kind'], yard: number, spot: number, more: Partial<ServiceJob> = {}): ServiceJob {
  const [cause, vehicle, , , near] = spots[spot]!;
  const startsAt = Date.now() + inGame(10);
  return { kind, truckId: null, vehicle: kind === 'stranger' ? vehicle : null, cause, near, routeId: `fake-${yard}-${spot}`, startsAt, thereAt: startsAt + inGame(40), readyAt: startsAt + inGame(80), backAt: startsAt + inGame(120), pays: 6600, costs: 2300, ...more };
}
function serviceTrucks(): ServiceTruck[] {
  const helpers = (now().helpers ??= {});
  const own = now().yards.flatMap((y) => {
    const shop = y.plots.find((p) => p.kind === 'workshop' && p.level > 0);
    const count = shop ? buildings.workshop[shop.level - 1]!.does.serviceTrucks! : 0;
    return Array.from({ length: count }, (_, i): ServiceTruck => {
      const id = y.id * 10 + i;
      const h = (helpers[id] ??= { name: helperNames[i]!, helpsOthers: true, job: null, done: 0 });
      if (h.job && h.job.backAt <= Date.now()) h.job = null;
      const left = Math.max(0, 3 - h.done);
      return { id, yardId: y.id, companyId, companyName: 'You', name: h.name, city: y.city, helpsOthers: h.helpsOthers, job: h.job, callsLeft: left, moreCallsAt: Date.now() + 2 * 3_600_000,
        callsText: left ? `${left} more call${left === 1 ? '' : 's'} today.` : 'The mechanic has done enough for today. New calls come after midnight.' };
    });
  });
  // One of another company goes round and round.
  const other = others()[0];
  const round = inGame(120);
  const since = Date.now() - (Date.now() % round);
  return !own.length || !other ? own : [...own, { id: 9001, yardId: other.id, companyId: other.companyId, companyName: other.name, name: 'Rescue 1', city: other.city, helpsOthers: null, callsLeft: null, moreCallsAt: null, callsText: null,
    job: jobFor('stranger', other.id, 0, { startsAt: since, thereAt: since + inGame(40), readyAt: since + inGame(80), backAt: since + round, pays: null, costs: null }) }];
}
const calls = () => serviceTrucks().filter((t) => t.companyId === companyId && t.id % 10 === 0 && serviceTrucks().some((s) => s.yardId === t.yardId && s.callsLeft)).flatMap((t) => spots.map(([cause, vehicle, east, north, near], i): Omit<Call, 'takes'> & { thereAt: number } => {
  const site = now().yards.find((y) => y.id === t.yardId)!.site!;
  const km = Math.round(Math.hypot(east * 70, north * 111) * 1.2);
  return { id: t.yardId * 100 + i, yardId: t.yardId, cause, vehicle, near, lon: site.lon + east, lat: site.lat + north, routeId: `fake-${t.yardId}-${i}`, km, driveMinutes: 40, workMinutes: 30 + 20 * i, thereAt: Date.now() + inGame(50),
    pays: 2400 + 80 * km + 800 * (i + 1), costs: 1000 + 60 * km, until: Date.now() + (25 + 12 * i) * 60_000 };
})).filter((c) => !(now().taken ??= []).includes(c.id));

/** With /?broken, the first truck has a flat tyre, and all four can help. */
function broken(): DriverMessage[] {
  const truck = [...known.values()].find((t) => t.companyId === companyId);
  if (!query.has('broken') || !truck) return [];
  const at = Date.now();
  const option = (id: DriverMessage['options'][number]['id'], price: number, minutes: number, isLate: boolean, helper: DriverMessage['options'][number]['serviceTruck'] = null) => ({ id, price, arrivesAt: at + minutes * 60_000, isLate, profit: 41_200 - price - (isLate ? 9000 : 0), serviceTruck: helper });
  const [own, other] = [serviceTrucks().find((t) => t.companyId === companyId), serviceTrucks().find((t) => t.companyId !== companyId)];
  const isOpen = !now().answered;
  return [{
    id: 99_999, at: at - 60_000, truckId: truck.id, truckName: truck.name, driver: { id: 1, name: 'Marta', face: 4, age: 52 }, kind: 'breakdown', cause: 'flat_tyre', near: 'Mill Village', isOpen, until: at + 17 * 60_000, answer: isOpen ? null : 'own', isRead: !isOpen,
    text: 'The tyre is flat. I heard a bang, and I hope it was only the tyre.',
    options: isOpen ? [option('quick', 9000, 92, false), option('cheap', 5000, 110, true), ...(own ? [option('own', 3400, 97, false, { id: own.id, companyId, name: own.name, comesAt: at + inGame(50) })] : []), ...(other ? [option('neighbour', 6100, 99, false, { id: other.id, companyId: other.companyId, name: other.name, comesAt: at + inGame(52) })] : [])] : [],
  }];
}

/** What is finished follows from the time. */
function now(): Saved {
  saved ??= begin((query.get('size') ?? 'small') as YardSize);
  const at = Date.now();
  for (const y of saved.yards) {
    if (y.isHome) y.city = homeCity;
    y.site ??= sitesOf(y.city)[y.id % 24] ?? null;
    y.movePrice ??= y.isHome ? 0 : catalogue.land.move; // from before there were places
    if (y.growsUntil !== null && y.growsUntil <= at) {
      Object.assign(y, { size: bigger[y.size], growsSince: null, growsUntil: null });
      y.plots = free(y.size).map((p, i) => y.plots[i] ?? p);
    }
    for (const p of y.plots) if (p.site && p.site.endsAt <= at) Object.assign(p, { level: p.site.level, site: null });
    const station = y.plots.find((p) => p.kind === 'fuel' && p.level > 0);
    const midnight = at + inReal(6);
    if (!station) y.fuel = null;
    else {
      y.fuel ??= { litres: 0, tank: 0, room: 0, price: 0, ordered: null, offer: { price: 0, until: 0 } };
      Object.assign(y.fuel, { tank: buildings.fuel[station.level - 1]!.does.litres, offer: { price: 141, until: midnight } });
      const { ordered, litres, price } = y.fuel;
      if (ordered && ordered.arrivesAt <= at) Object.assign(y.fuel, { litres: litres + ordered.litres, price: (litres * price + ordered.litres * ordered.price) / (litres + ordered.litres), ordered: null });
    }
    if (y.fuel) y.fuel.room = Math.max(0, Math.floor(y.fuel.tank - y.fuel.litres - (y.fuel.ordered?.litres ?? 0)));
    y.back = y.isHome ? null : later40(worthOf(y));
    for (const p of y.plots) {
      p.back = p.level ? later40(worthOfPlot(p)) : null;
      if (p.site) p.site.back = stopBack(buildings[p.kind!][p.site.level - 1]!.price, p.site.startedAt);
    }
    const levels = y.plots.flatMap((p) => (p.kind && p.level ? buildings[p.kind][p.level - 1]! : []));
    y.books = { earns: levels.reduce((sum, l) => sum + (l.does.earns ?? 0), 0), costs: levels.reduce((sum, l) => sum + l.costs, 0), nextAt: at + 5 * 3_600_000 };
  }
  localStorage.setItem(key, JSON.stringify(saved));
  return saved;
}
const has = (kind: BuildingKind, level = 1) => now().yards.some((y) => y.plots.some((p) => p.kind === kind && p.level >= level));
const withService = (t: Truck): Truck => (t.companyId !== companyId ? t : {
  ...t, service: has('workshop') ? { isOn: now().service[t.id] ?? true, kmLeft: Math.max(0, 6200 - t.id * 1700) } : null, shinesUntil: has('wash') ? Date.now() + 3_600_000 : null,
});
const known = new Map<number, Truck>();
const live = (m: Record<string, unknown>) => {
  for (const t of (m.trucks as Truck[] | undefined) ?? []) known.set(t.id, t);
  return { ...m, now: Date.now(), balance: Number(m.balance) - now().spent, yards: structuredClone(now().yards), yardMap, serviceTrucks: serviceTrucks(), calls: calls(), ...(query.has('broken') && { messages: { open: now().answered ? 0 : 1, unread: now().answered ? 0 : 1 } }), trucks: (m.trucks as Truck[]).map((t) => (t.companyId === companyId ? withCare(withService(t)) : t)) };
};
const tellAll = () => { yardMap++; if (last) tell?.({ ...last, trucks: [...known.values()] }); };
const later = (at: number) => setTimeout(tellAll, at - Date.now() + 50);
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const refuse = (error: string) => json({ error }, 409);

/** Every other company has a yard, always the same one. */
function yardsOf(company: number): PublicYard[] {
  const home = [...known.values()].find((t) => t.companyId === company)?.cityId ?? homeCity;
  const kinds: BuildingKind[] = ['workshop', 'warehouse', 'office', 'wash', 'fuel', 'warehouse'];
  const size: YardSize = company % 2 ? 'medium' : 'small';
  return [{
    id: company * 100, city: home, size, isHome: true, site: sitesOf(home)[(company * 5 + 2) % 24] ?? null, growth: null, look: { wall: company % 3 ? 'wall-steel' : 'wall-hedge', gate: 'gate-stone', 'large-1': 'fountain', 'tree-1': 'tree-cherry', 'tree-2': 'tree-fir', sign: 'sign-board', flags: 'flags-four' },
    plots: free(size).map(({ plot }, i) => ({ plot, kind: kinds[(i + company) % 6]!, level: i === 2 ? 0 : 2, site: i === 2 ? { level: 1, step: 2 } : null })),
  }];
}

async function answer(path: string, init?: RequestInit): Promise<Response | null> {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
  if (path === '/api/world') {
    const res = await real(path, init);
    world = (await res.clone().json()) as World;
    // For pictures: /?hour=11 shows the game at that time of the day.
    const hour = ((world.epoch + (Date.now() - world.epoch) * world.speed) / 3_600_000) % 24;
    if (query.has('hour')) world.epoch += ((hour - Number(query.get('hour'))) * 3_600_000) / (world.speed - 1);
    return json(world);
  }
  const care = await answerCare(path, init, body, real, homeCity, companyId, known, has('workshop'), tellAll);
  if (care) return care;
  if (path === '/api/me') {
    const res = await real(path, init);
    const me = await res.clone().json();
    if (me?.company) [homeCity, companyId] = [me.company.homeCity, me.company.id];
    return res;
  }
  if (path.startsWith('/api/yard/catalogue')) return json(catalogue);
  if (path.startsWith('/api/routes/fake-')) return json(roadOf(path.slice('/api/routes/'.length)));
  if (path === '/api/messages') return json([...broken(), ...((await (await real(path, init)).json().catch(() => [])) as DriverMessage[])]);
  if (path === '/api/messages/99999/answer') {
    now().answered = true;
    const helper = now().helpers?.[body.serviceTruckId];
    if (helper && body.option === 'own') helper.job = jobFor('own', Math.floor(body.serviceTruckId / 10), 0, { truckId: broken()[0]!.truckId });
    tellAll();
    return json({});
  }
  const took = /^\/api\/calls\/(\d+)$/.exec(path);
  if (took) {
    const [yard, spot] = [Math.floor(Number(took[1]) / 100), Number(took[1]) % 100];
    const call = calls().find((c) => c.id === Number(took[1]));
    const helper = now().helpers![body.serviceTruckId]!;
    if (!call || helper.job) return refuse('somebody else has helped by now');
    now().taken!.push(call.id);
    Object.assign(helper, { job: jobFor('stranger', yard, spot, { pays: call.pays, costs: call.costs }), done: helper.done + 1 });
    tellAll();
    return json({});
  }
  const helper = /^\/api\/service-trucks\/(\d+)$/.exec(path);
  if (helper) {
    Object.assign(now().helpers![Number(helper[1])]!, body);
    tellAll();
    return json({});
  }
  const trip = (init?.method ?? 'GET') !== 'GET' ? null : /^\/api\/trips\/\d+$/.exec(path);
  if (trip) {
    const res = await real(path, init);
    return res.ok ? json({ ...(await res.json()), serviceTrucks: [{ kind: 'own', name: 'Helper', companyId, companyName: 'You' }] }) : res;
  }
  if (path.startsWith('/api/market')) {
    const res = await real(path, init);
    if (!res.ok || !has('warehouse')) return res;
    let left = 1;
    return json((await res.json()).map((f: Freight) => (f.from === homeCity && !f.training && left-- > 0 ? { ...f, isOwn: true } : f)));
  }
  const others = /^\/api\/companies\/(\d+)\/yards$/.exec(path);
  if (others) {
    const company = Number(others[1]);
    return json({ name: [...known.values()].find((t) => t.companyId === company)?.companyName ?? 'Somebody', yards: yardsOf(company) });
  }
  if (path.startsWith('/api/dispatcher')) return desks(path, init, body);
  const service = /^\/api\/trucks\/(\d+)\/service$/.exec(path);
  if (service) now().service[Number(service[1])] = body.isOn;
  if (path === '/api/yards/map') return json(everyYard());
  const wanted = /^\/api\/cities\/([^/]+)\/sites$/.exec(path);
  if (wanted) return json(freeSites(wanted[1]!));
  const [, id, what] = /^\/api\/yards(?:\/(\d+)\/([a-z-]+))?$/.exec(path) ?? [];
  if (!service && !/^\/api\/yards/.test(path)) return null;
  await new Promise((r) => setTimeout(r, 250));
  const all = now();
  const yard = all.yards.find((y) => y.id === Number(id));
  const pay = (cents: number) => { all.spent += cents; };
  if (body.siteId?.endsWith('-5')) lost.add(body.siteId);
  const place = body.siteId && freeSites(yard?.city ?? body.city).find((s) => s.id === body.siteId);
  if (body.siteId && !place) return refuse('somebody else has this place by now, choose another one');
  const isPrice = (price: number) => body.price === price;
  const another = () => refuse('this has another price now, look at it again');
  if (path === '/api/yards') {
    if (!isPrice(catalogue.land.price)) return another();
    pay(catalogue.land.price);
    const id = Math.max(...all.yards.map((y) => y.id)) + 1;
    all.yards.push({ ...newYard(id, body.city, 'small', false), site: place });
    tellAll();
    return json({ id });
  } else if (yard) {
    const plot = yard.plots.find((p) => p.plot === body.plot)!;
    if (what === 'move') {
      if (!isPrice(yard.movePrice)) return another();
      pay(yard.movePrice);
      Object.assign(yard, { site: place, movePrice: catalogue.land.move });
    } else if (what === 'build') {
      if (plot.site || yard.plots.filter((p) => p.site).length >= catalogue.sizes[yard.size].sites) return refuse('the workers are busy with another building');
      const level = (plot.level + 1) as BuildingLevel;
      const { price, hours } = buildings[body.kind as BuildingKind][level - 1]!;
      if (!isPrice(price)) return another();
      Object.assign(plot, { kind: body.kind, site: { level, startedAt: Date.now(), endsAt: Date.now() + inReal(hours), back: stopBack(price, Date.now()) } });
      pay(price);
      later(plot.site!.endsAt);
    } else if (what === 'stop') {
      if (!plot.site) return refuse('nothing is built there now');
      const { price } = buildings[plot.kind!][plot.site.level - 1]!;
      const amount = Date.now() - plot.site.startedAt < 600_000 ? price : price / 2;
      pay(-amount);
      Object.assign(plot, { site: null, ...(plot.level === 0 && { kind: null }) });
      tellAll();
      return json({ amount });
    } else if (what === 'tear-down') {
      const amount = Math.round(worthOfPlot(plot) * 0.4);
      pay(-amount);
      Object.assign(plot, { kind: null, level: 0, site: null });
      tellAll();
      return json({ amount });
    } else if (what === 'grow') {
      const { price, hours } = catalogue.sizes[yard.size].grow!;
      if (!isPrice(price)) return another();
      Object.assign(yard, { growsSince: Date.now(), growsUntil: Date.now() + inReal(hours) });
      pay(price);
      later(yard.growsUntil!);
    } else if (what === 'leave') {
      pay(-Math.round(worthOf(yard) * 0.4));
      all.yards = all.yards.filter((y) => y !== yard);
    } else if (what === 'look') {
      const price = priceOf(body.look, yard.owned);
      if (price !== body.price) return refuse('the price is another one now');
      pay(price);
      yard.look = body.look;
      const used = new Map<string, number>();
      for (const item of Object.values(body.look) as string[]) used.set(item, (used.get(item) ?? 0) + 1);
      for (const [item, count] of used) yard.owned = { ...yard.owned, [item]: Math.max(count, (yard.owned as Record<string, number>)[item] ?? 0) };
    } else if (what === 'fuel') {
      yard.fuel!.ordered = { litres: body.litres, price: body.price, arrivesAt: Date.now() + inReal(4) };
      later(yard.fuel!.ordered.arrivesAt);
    }
  }
  tellAll();
  return json({});
}

async function desks(path: string, init: RequestInit | undefined, body: { desk?: number } | null): Promise<Response | null> {
  if (path === '/api/dispatcher') return json({ ...await (await real(path, init)).json(), desks: has('office', 2) ? 2 : 1 });
  if (path !== '/api/dispatcher?desk=2' && body?.desk !== 2) return null;
  if (path.endsWith('/hire')) now().second = { name: 'Zdeněk', age: 44, face: 812, hiredAt: Date.now(), nextPayAt: Date.now() + 36e5 * 30, state: 'works' };
  if (path.endsWith('/dismiss')) now().second = null;
  if (body) return json({});
  return json({ ...await (await real('/api/dispatcher')).json(), person: now().second, canHire: true, why: null, desks: 2 });
}

export function start(): void {
  // For pictures and tests: other yards, such as fakeYards({ spent: -9e6 }, { size: 'medium', plots: [{ plot: 1, kind: 'office', level: 2, site: null }] })
  Object.assign(window, {
    /** All prices for land and buildings are so much of what they are now, as when an admin changes them: fakePrices(1.5) */
    fakePrices: (times: number) => {
      for (const l of Object.values(buildings).flat()) l.price *= times;
      for (const s of Object.values(catalogue.sizes)) if (s.grow) s.grow.price *= times;
      catalogue.land.price *= times;
    },
    fakeYards: (more: Partial<Saved>, ...yards: (Partial<Yard> & { size: YardSize })[]) => {
      saved = { ...begin('small'), ...more, ...(yards.length > 0 && { yards: yards.map((y, i) => ({ ...newYard(i + 1, y.city ?? homeCity, y.size, i === 0), ...y, plots: free(y.size).map((p) => y.plots?.find((q) => q.plot === p.plot) ?? p) })) }) };
      now();
      tellAll();
    },
  });
  window.fetch = async (input, init) => (typeof input === 'string' && input.startsWith('/api/') && await answer(input, init)) || real(input, init);
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if (!String(url).endsWith('/api/live')) return;
      let listener: ((e: MessageEvent) => void) | null = null;
      tell = (m) => listener?.(new MessageEvent('message', { data: JSON.stringify(live(m as Record<string, unknown>)) }));
      Object.defineProperty(this, 'onmessage', { set: (l: typeof listener) => { listener = l; } });
      this.addEventListener('message', (e) => {
        const m = JSON.parse(e.data);
        last = { ...last, ...m };
        tell!(m);
      });
    }
  };
}
