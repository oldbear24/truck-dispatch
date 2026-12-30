// Only for development, with fake.ts: parts that wear and are replaced, with the first numbers of the contract. /?care=self begins with worn parts.
import type { BookEntry, Care, CareRule, CareWay, FleetCare, NewPart, Quality, Quote, Truck, Workshop } from '../api';
import { type CarePart, carePartsOf } from '../garage/catalogue/maintenance';
import { modelOf } from '../garage/catalogue/vehicles';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const key = 'fake-care';
/** Km from 100 to 30 %, price in cents, and minutes in the game. */
const lives: Partial<Record<CarePart, [km: number, price: number, minutes: number]>> = {
  oil: [12_000, 8400, 20], 'tyres-1': [30_000, 12_000, 20], 'tyres-2': [30_000, 12_000, 20], 'tyres-3': [30_000, 12_000, 20], brakes: [30_000, 18_000, 40], battery: [40_000, 10_000, 10], body: [50_000, 20_000, 60],
  cooling: [60_000, 15_000, 40], suspension: [70_000, 35_000, 60], gearbox: [120_000, 60_000, 120], engine: [200_000, 120_000, 240],
};
interface One { way: CareWay; parts: Partial<Record<CarePart, number>>; cheap?: CarePart[]; planned: { shop: Workshop; items: NewPart[] } | null; book: BookEntry[] }
interface Saved { rule: CareRule; vehicles: Record<number, One> }
const tired: Partial<Record<CarePart, number>>[] = [
  { oil: 33, 'tyres-1': 27, 'tyres-2': 58, brakes: 46, battery: 71, body: 52, cooling: 77, suspension: 69, gearbox: 81, engine: 88 },
  { oil: 62, 'tyres-1': 38, 'tyres-2': 55, brakes: 74, battery: 80, body: 66, cooling: 85, suspension: 72, gearbox: 90, engine: 93 },
  { oil: 71, 'tyres-1': 64, 'tyres-2': 60, 'tyres-3': 63, brakes: 24, battery: 58, body: 49, cooling: 81, suspension: 36, gearbox: 77, engine: 85 },
];
let saved: Saved = JSON.parse(localStorage.getItem(key) ?? 'null') ?? { rule: { below: 35, where: 'any', upTo: 100_000 }, vehicles: {} };
const begins = new URLSearchParams(location.search).get('care') as CareWay | null;
if (begins) saved = { rule: saved.rule, vehicles: {} };
const keep = () => localStorage.setItem(key, JSON.stringify(saved));

/** With the way "all", the condition is only a picture between 60 and 100 %. */
const fresh = (t: Truck, part: number) => 60 + ((t.number * 13 + part * 17) % 41);
const partsOf = (t: Truck) => carePartsOf(modelOf(t.model).kind, modelOf(t.model).axles);
function oneOf(t: Truck): One {
  if (!saved.vehicles[t.id]) {
    const day = 24 * 3_600_000;
    saved.vehicles[t.id] = {
      way: begins ?? 'all', parts: Object.fromEntries(partsOf(t).map((p, i) => [p, begins && begins !== 'all' ? tired[(t.number - 1) % 3]![p] ?? 80 : fresh(t, i)])), planned: null,
      book: begins ? [
        { id: 3, at: Date.now() - 2 * day, meters: 41_200_000, city: 'prague', shop: 'own', items: [{ part: 'oil', quality: 'original' }, { part: 'battery', quality: 'original' }], price: 13_800, by: 'you' },
        { id: 2, at: Date.now() - 6 * day, meters: 29_700_000, city: 'dresden', shop: 'city', items: [{ part: 'tyres-2', quality: 'cheap' }], price: 7200, by: 'rule' },
        { id: 1, at: Date.now() - 9 * day, meters: 22_400_000, city: 'prague', shop: 'city', items: [{ part: 'oil', quality: 'original' }, { part: 'brakes', quality: 'original' }], price: 26_400, by: 'you' },
      ] : [],
    };
    keep();
  }
  return saved.vehicles[t.id]!;
}
const caresFor = (one: One) => (Object.entries(one.parts) as [CarePart, number][]).filter(([, percent]) => percent < (one.way === 'rules' ? 30 : 40)).sort((a, b) => a[1] - b[1]).map(([part, percent]) => ({ part, percent, kmLeft: kmLeft(part, percent), quality: qualityOf(one, part) }));
const qualityOf = (one: One, part: CarePart): Quality => (one.cheap?.includes(part) ? 'cheap' : 'original');
const kmLeft = (part: CarePart, percent: number) => Math.max(0, Math.round((lives[part]![0] * (percent - 30)) / 70));
/** The rule has done its work already, but not what is too expensive for it. */
const dueOf = (one: One) => (one.way === 'all' ? [] : caresFor(one).filter((p) => !one.planned?.items.some((i) => i.part === p.part)).filter((p) => one.way === 'self' || lives[p.part]![1] > saved.rule.upTo));

const toAllOf = (t: Truck) => partsOf(t).reduce((sum, p) => sum + Math.round((lives[p]![1] * Math.max(0, 80 - oneOf(t).parts[p]!)) / 70), 0);
function change(t: Truck, way: CareWay): void {
  const one = oneOf(t);
  if (one.way === 'all' || way === 'all') for (const p of partsOf(t)) one.parts[p] = one.way === 'all' ? 80 : Math.max(80, one.parts[p]!);
  Object.assign(one, { way, planned: null });
}

export const withCare = (t: Truck): Truck => {
  if (!t.own) return t;
  const one = oneOf(t);
  const shape = { body: Math.ceil(one.parts.body! / 10) * 10, tyres: Math.ceil(Math.min(...partsOf(t).filter((p) => p.startsWith('tyres')).map((p) => one.parts[p]!)) / 10) * 10 };
  return { ...t, shape, own: { ...t.own, care: { way: one.way, due: dueOf(one).map((p) => p.part), planned: one.planned?.items.length ?? 0 } } };
};

export async function answerCare(path: string, init: RequestInit | undefined, body: Record<string, unknown> | null, real: typeof fetch, homeCity: string, companyId: number, known: ReadonlyMap<number, Truck>, hasWorkshop: boolean, tellAll: () => void): Promise<Response | null> {
  const [, , what, id, more] = path.split('/');
  const own = [...known.values()].filter((t) => t.companyId === companyId);
  const truck = own.find((t) => t.id === Number(id));
  const shopsOf = (t: Truck): Care['shops'] => {
    const job = (percentOff: number) => Object.fromEntries(partsOf(t).map((p) => {
      const [km, price, minutes] = lives[p]!;
      const now = Math.round((price * (100 - percentOff)) / 100);
      return [p, { minutes: Math.round(minutes * (percentOff >= 25 ? 0.7 : 1)), original: { price: now, km }, cheap: { price: Math.round(now * 0.6), km: Math.round(km * 0.65) } }];
    }));
    return [...(hasWorkshop ? [{ id: 'own' as const, city: homeCity, percentOff: 25, jobs: job(25) }] : []), { id: 'city', city: t.cityId ?? homeCity, percentOff: hasWorkshop ? 12.5 : 0, jobs: job(hasWorkshop ? 12.5 : 0) }];
  };
  const sumOf = (t: Truck, shop: Workshop, items: NewPart[]) => {
    const { jobs } = shopsOf(t).find((s) => s.id === shop)!;
    return { price: items.reduce((sum, i) => sum + jobs[i.part]![i.quality].price, 0), minutes: items.reduce((sum, i) => sum + jobs[i.part]!.minutes, 0) };
  };
  if (path === '/api/care') return json({ rule: saved.rule, vehicles: own.map((t) => { const one = oneOf(t); return { id: t.id, way: one.way, due: dueOf(one), why: one.way === 'rules' && dueOf(one).length ? 'price' : null }; }), toAll: own.filter((t) => oneOf(t).way !== 'all').reduce((sum, t) => sum + toAllOf(t), 0) } satisfies FleetCare);
  if (path === '/api/care/all') { for (const t of own) change(t, body!.way as CareWay); keep(); tellAll(); return json({}); }
  if (path === '/api/care/rule') { saved.rule = body as unknown as CareRule; keep(); return json({}); }
  if (path === '/api/quotes' && truck === undefined && body) {
    const t = own.find((o) => o.id === Number(body.truckId));
    const res = await real(path, init);
    if (!res.ok || !t) return res;
    const [quote, one] = [(await res.json()) as Quote, oneOf(t)];
    if (one.way === 'all') return json(quote);
    const listed = one.planned?.items.map((i) => i.part) ?? [];
    const bad = caresFor(one).filter((p) => p.percent < 30 && !listed.includes(p.part));
    const repairs = one.planned && { ...one.planned, ...sumOf(t, one.planned.shop, one.planned.items) };
    if (repairs) Object.assign(quote, { costs: { ...quote.costs, upkeep: repairs.price }, profit: quote.profit + quote.costs.upkeep - repairs.price });
    return json({ ...quote, wear: bad.length || repairs ? { moreFuel: bad.length ? 2 : 0, risk: bad.length ? 'higher' : 'usual', because: bad.map((p) => p.part), repairs, isLeftOut: false } : null } satisfies Quote);
  }
  if (!truck || (what !== 'trucks' && what !== 'vehicles')) return null;
  const one = oneOf(truck);
  if (what === 'trucks' && more === 'care') {
    const shops = shopsOf(truck);
    return json({
      way: one.way, parts: partsOf(truck).map((part) => ({ part, percent: one.parts[part]!, kmLeft: one.way === 'all' ? null : kmLeft(part, one.parts[part]!), quality: qualityOf(one, part) })), shops, canNow: truck.cityId !== null,
      planned: one.planned && { ...one.planned, ...sumOf(truck, one.planned.shop, one.planned.items) }, ways: { all: 500, rules: hasWorkshop ? 360 : 490, self: hasWorkshop ? 340 : 470 },
      toAll: toAllOf(truck), breaksLess: one.way === 'all' ? 0 : Math.round(partsOf(truck).reduce((sum, p) => sum + Math.max(0, one.parts[p]! - 30), 0) / partsOf(truck).length * 0.43), defect: null, value: truck.own!.value === null ? null : { now: truck.own!.value - (one.way === 'all' ? 0 : toAllOf(truck)), kept: truck.own!.value },
    } satisfies Care);
  }
  if (what === 'trucks' && more === 'book') {
    const total = one.book.reduce((sum, e) => sum + e.price, 0);
    return json({ entries: one.book, total, per100Km: one.book.length ? Math.round(total / 432) : null, isComplete: true, isOld: truck.own!.isInherited });
  }
  if (what === 'vehicles' && more === 'care') {
    change(truck, body!.way as CareWay);
  } else if (what === 'vehicles' && more === 'repairs') {
    const { shop, items, isNow } = body as unknown as { shop: Workshop; items: NewPart[]; isNow: boolean };
    one.planned = !isNow && items.length ? { shop, items } : null;
    if (isNow) {
      for (const i of items) one.parts[i.part] = 100;
      one.cheap = [...(one.cheap ?? []).filter((p) => !items.some((i) => i.part === p)), ...items.filter((i) => i.quality === 'cheap').map((i) => i.part)];
      one.book.unshift({ id: Date.now(), at: Date.now(), meters: 43_200_000, city: truck.cityId!, shop, items, price: sumOf(truck, shop, items).price, by: 'you' });
    }
  } else return null;
  keep();
  tellAll();
  return json({});
}
