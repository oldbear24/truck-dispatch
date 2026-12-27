// A small stand-in for the server. It follows the same rules for hours, costs
// and offers, but it runs in the browser and forgets everything on reload.

import { cargoName, payPerKm } from './freight';
import type { Cost, Freight, NewsItem, Quote, Segment, StageKind, Transaction, Trip, Truck, Visit } from './types';
import { cities, cityName, roadBetween } from './world';

const minute = 60_000;
const hour = 60 * minute;

export const player = { id: 1, name: 'Lantern Haulage' };
const rivals = [{ id: 2, name: 'Blue Mile Freight' }, { id: 3, name: 'Northgate Cargo' }];

/** Monday evening, 1 March of the first game year. */
export const epoch = Date.UTC(2027, 2, 1, 20);
/** Game time per real time. The real game runs at 4. */
export const speed = 300;

const cargoes = [
  { id: 'pallets', pay: 1, min: 8, max: 24 },
  { id: 'beverages', pay: 0.95, min: 18, max: 24 },
  { id: 'paper', pay: 0.95, min: 16, max: 24 },
  { id: 'furniture', pay: 1, min: 5, max: 12 },
  { id: 'food', pay: 1.05, min: 10, max: 22 },
  { id: 'steel', pay: 1.05, min: 20, max: 25 },
  { id: 'car_parts', pay: 1.12, min: 6, max: 18 },
  { id: 'machinery', pay: 1.2, min: 8, max: 24 },
];

interface SampleTruck extends Truck {
  /** When a rival looks for its next load. */
  leavesAt: number | null;
}

export interface Sample {
  /** State of the random numbers, so that every start is the same. */
  seed: number;
  lastId: number;
  balance: number;
  trucks: SampleTruck[];
  offers: Freight[];
  /** Newest first, like the news. */
  transactions: Transaction[];
  news: NewsItem[];
  /** Every arrival of the player's trucks. */
  visits: Visit[];
  marketAt: number;
}

function random(s: Sample): number {
  s.seed = (s.seed + 0x6d2b79f5) | 0;
  let t = Math.imul(s.seed ^ (s.seed >>> 15), 1 | s.seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
}
const pick = <T>(s: Sample, list: readonly T[]) => list[Math.floor(random(s) * list.length)]!;

/** Loading, driving with the breaks that EU rules ask for, and unloading. */
export function planTrip(from: string, to: string, departsAt: number, isEmpty: boolean): Segment[] {
  const total = roadBetween(from, to).points.at(-1)![2];
  const list: Segment[] = [];
  let at = departsAt;
  let driven = 0;
  const add = (kind: StageKind, time: number) => {
    const driveTo = kind === 'drive' ? driven + time : driven;
    list.push({ kind, startsAt: at, endsAt: at + time, driveFrom: driven, driveTo });
    at += time;
    driven = driveTo;
  };
  if (!isEmpty) add('load', hour);
  for (let shifts = 1; driven < total; shifts++) {
    add('drive', Math.min(4.5 * hour, total - driven));
    if (driven >= total) break;
    if (shifts % 2) add('break', 45 * minute);
    else add('rest', 11 * hour);
  }
  if (!isEmpty) add('unload', hour);
  return list;
}

export function costsOf(meters: number, segments: Segment[]): Record<Cost, number> {
  const km = meters / 1000;
  const paid = segments.reduce((sum, s) => sum + (s.kind === 'rest' ? 0 : s.endsAt - s.startsAt), 0);
  return { fuel: Math.round(km * 45), tolls: Math.round(km * 20), wages: Math.round((paid / hour) * 1400), upkeep: Math.round(km * 5) };
}
const sum = (costs: Record<Cost, number>) => costs.fuel + costs.tolls + costs.wages + costs.upkeep;

/** The customer pays 5 % less for every hour that has begun, up to half. */
const penaltyOf = (f: Freight, arrivesAt: number) =>
  arrivesAt <= f.dueAt ? 0 : Math.round((f.reward * Math.min(50, Math.ceil((arrivesAt - f.dueAt) / hour) * 5)) / 100);

export function quoteFor(from: string, to: string, departsAt: number, freight: Freight | null): Quote {
  const { meters } = roadBetween(from, to);
  const segments = planTrip(from, to, departsAt, !freight);
  const arrivesAt = segments.at(-1)!.endsAt;
  const costs = costsOf(meters, segments);
  const penalty = freight ? penaltyOf(freight, arrivesAt) : 0;
  return { meters, departsAt, arrivesAt, segments, penalty, costs, profit: (freight?.reward ?? 0) - penalty - sum(costs) };
}

function newOffer(s: Sample, from: string, now: number): Freight {
  const to = pick(s, cities.filter((c) => c.id !== from)).id;
  const { meters } = roadBetween(from, to);
  const cargo = pick(s, cargoes);
  const reward = Math.round((((meters / 1000) * 160 + 6000) * cargo.pay * (0.85 + 0.4 * random(s))) / 500) * 500;
  const needed = planTrip(from, to, 0, false).at(-1)!.endsAt;
  const open = (12 + Math.floor(random(s) * 37)) * hour;
  return {
    id: ++s.lastId, from, to, cargo: cargo.id, tonnes: cargo.min + Math.floor(random(s) * (cargo.max - cargo.min + 1)), reward, meters,
    expiresAt: now + open, dueAt: now + open + needed + (2 + Math.floor(random(s) * 11)) * hour,
  };
}

function depart(s: Sample, truck: SampleTruck, order: Freight | string, at: number): void {
  const freight = typeof order === 'string' ? null : order;
  const from = truck.cityId!;
  const to = freight ? freight.to : (order as string);
  const segments = planTrip(from, to, at, !freight);
  truck.trip = { id: ++s.lastId, from, to, meters: roadBetween(from, to).meters, departedAt: at, arrivesAt: segments.at(-1)!.endsAt, segments, freight };
  truck.cityId = null;
  truck.leavesAt = null;
  const what = freight ? cargoName(freight.cargo).toLowerCase() : 'no load';
  tell(s, at, 'sent', truck, from, `${nameOf(truck)} left ${cityName(from)} for ${cityName(to)} with ${what}.`);
}

const nameOf = (t: Truck) => (t.companyId === player.id ? `Truck ${t.number}` : t.companyName);

function tell(s: Sample, at: number, kind: NewsItem['kind'], truck: Truck | null, city: string, text: string, amount: number | null = null): void {
  s.news.unshift({ id: ++s.lastId, at, kind, companyId: truck?.companyId ?? null, truck: truck?.number ?? null, city, text, amount });
  s.news.length = Math.min(s.news.length, 60);
}

function book(s: Sample, at: number, kind: Transaction['kind'], trip: Trip | null, amount: number, parts: Transaction['parts'] = {}): void {
  s.balance += amount;
  s.transactions.unshift({ id: ++s.lastId, at, kind, from: trip?.from ?? null, to: trip?.to ?? null, amount, balance: s.balance, parts });
}

function look(s: Sample, city: string, at: number): Visit {
  const here = s.offers.filter((f) => f.from === city);
  return { city, at, loads: here.length, perKm: here.length ? here.reduce((sum, f) => sum + payPerKm(f), 0) / here.length : null };
}

function arrive(s: Sample, truck: SampleTruck, trip: Trip): void {
  const at = trip.arrivesAt;
  truck.trip = null;
  truck.cityId = trip.to;
  let change: number | null = null;
  if (truck.companyId === player.id) {
    const before = s.balance;
    if (trip.freight) book(s, at, 'freight', trip, trip.freight.reward - penaltyOf(trip.freight, at));
    const c = costsOf(trip.meters, trip.segments);
    book(s, at, 'trip_costs', trip, -sum(c), { fuel: -c.fuel, tolls: -c.tolls, wages: -c.wages, upkeep: -c.upkeep });
    change = s.balance - before;
    s.visits.unshift(look(s, trip.to, at));
  } else truck.leavesAt = at + (2 + random(s) * 5) * hour;
  tell(s, at, trip.freight ? 'delivered' : 'arrived', truck, trip.to, trip.freight
    ? `${nameOf(truck)} delivered ${cargoName(trip.freight.cargo).toLowerCase()} to ${cityName(trip.to)}.`
    : `${nameOf(truck)} arrived in ${cityName(trip.to)} without a load.`, change);
  if (truck.next) {
    const freight = truck.next;
    truck.next = null;
    depart(s, truck, freight, at);
  }
}

/** How many offers each city tends to have. Larger cities have more. */
const demand: Record<string, number> = {
  prague: 5, brno: 2, ostrava: 2, plzen: 1, dresden: 3, leipzig: 3, berlin: 5, magdeburg: 2, hanover: 4, hamburg: 5, kiel: 3, rostock: 1,
};

/** Clears old offers and adds a few where not enough are left. */
function openMarket(s: Sample, now: number): void {
  s.offers = s.offers.filter((f) => f.expiresAt > now);
  for (let i = 0; i < 2; i++) {
    const short = cities.filter((c) => s.offers.filter((f) => f.from === c.id).length < demand[c.id]!);
    if (short.length > 0) s.offers.push(newOffer(s, pick(s, short).id, now));
  }
  s.marketAt = now + hour;
}

function rivalTakes(s: Sample, truck: SampleTruck, at: number): void {
  const here = s.offers.filter((f) => f.from === truck.cityId);
  if (here.length === 0) {
    truck.leavesAt = at + 2 * hour;
    return;
  }
  const freight = pick(s, here);
  s.offers = s.offers.filter((f) => f !== freight);
  depart(s, truck, freight, at);
}

/** Lets everything happen that is due. Returns the same object if nothing is. */
export function advance(old: Sample, now: number): Sample {
  let s: Sample | null = null;
  for (;;) {
    const events: { at: number; run: (s: Sample) => void }[] = [{ at: (s ?? old).marketAt, run: (k) => openMarket(k, k.marketAt) }];
    (s ?? old).trucks.forEach((t, i) => {
      if (t.trip) events.push({ at: t.trip.arrivesAt, run: (k) => arrive(k, k.trucks[i]!, k.trucks[i]!.trip!) });
      else if (t.leavesAt !== null) events.push({ at: t.leavesAt, run: (k) => rivalTakes(k, k.trucks[i]!, k.trucks[i]!.leavesAt!) });
    });
    const first = events.reduce((a, b) => (b.at < a.at ? b : a));
    if (first.at > now) return s ?? old;
    s ??= structuredClone(old);
    first.run(s);
  }
}

/** Sends a parked truck, or books the load for when it arrives. */
export function send(old: Sample, truckId: number, order: Freight | { to: string }, now: number): Sample {
  const s = structuredClone(old);
  const truck = s.trucks.find((t) => t.id === truckId)!;
  if ('to' in order && !('id' in order)) {
    if (truck.cityId) depart(s, truck, order.to, now);
    return s;
  }
  const freight = s.offers.find((f) => f.id === order.id);
  if (!freight) return old;
  s.offers = s.offers.filter((f) => f !== freight);
  if (truck.cityId) depart(s, truck, freight, now);
  else truck.next = freight;
  return s;
}

/** For demonstrations: the player's next arrival happens now. */
export function deliverNow(old: Sample, now: number): Sample {
  const s = structuredClone(old);
  const trips = s.trucks.flatMap((t) => (t.companyId === player.id && t.trip ? [t.trip] : []));
  const trip = trips.sort((a, b) => a.arrivesAt - b.arrivesAt)[0];
  if (!trip) return old;
  const early = trip.arrivesAt - now;
  trip.departedAt -= early;
  trip.arrivesAt -= early;
  for (const g of trip.segments) {
    g.startsAt -= early;
    g.endsAt -= early;
  }
  return advance(s, now);
}

/** Three trucks, two of them on the road, and rivals on their way. */
export function newSample(now: number): Sample {
  const s: Sample = { seed: 20, lastId: 0, balance: 0, trucks: [], offers: [], transactions: [], news: [], visits: [], marketAt: now + hour };
  for (const c of cities) for (let i = 0; i < demand[c.id]!; i++) s.offers.push(newOffer(s, c.id, now));

  const add = (company: typeof player, number: number, cityId: string): SampleTruck => {
    const truck: SampleTruck = {
      id: s.trucks.length + 1, number, companyId: company.id, companyName: company.name, cityId, trip: null, next: null, leavesAt: null,
    };
    s.trucks.push(truck);
    return truck;
  };
  /** Puts a truck on the road so that it arrives after the given time. */
  const onTheRoad = (truck: SampleTruck, to: string, arrivesIn: number) => {
    const from = truck.cityId!;
    const offer = { ...newOffer(s, from, now), to, meters: roadBetween(from, to).meters };
    offer.reward = Math.round(((offer.meters / 1000) * 176 + 6000) / 500) * 500;
    const length = planTrip(from, to, 0, false).at(-1)!.endsAt;
    offer.dueAt = now + arrivesIn + 5 * hour;
    depart(s, truck, offer, now + arrivesIn - length);
  };

  book(s, now - 70 * hour, 'capital', null, 1_000_000);
  const past = (from: string, to: string, ago: number) => {
    const truck = add(player, 0, from);
    s.trucks.pop();
    onTheRoad(truck, to, -ago);
    arrive(s, truck, truck.trip!);
  };
  past('brno', 'dresden', 52 * hour);
  past('dresden', 'hamburg', 28 * hour);
  past('berlin', 'prague', 7 * hour);
  s.news = [];
  // The notebook of the weeks before.
  for (const [city, loads, perKm, days] of [
    ['berlin', 2, 141, 9], ['hamburg', 4, 168, 10], ['berlin', 1, 137, 13], ['dresden', 3, 175, 15], ['berlin', 2, 146, 18], ['ostrava', 1, 162, 20], ['hamburg', 5, 172, 24],
  ] as const) s.visits.push({ city, loads, perKm, at: now - days * 24 * hour });

  onTheRoad(add(player, 1, 'dresden'), 'kiel', 3.4 * hour);
  add(player, 2, 'prague');
  onTheRoad(add(player, 3, 'ostrava'), 'berlin', 7.5 * hour);
  onTheRoad(add(rivals[0]!, 1, 'hanover'), 'dresden', 5 * hour);
  onTheRoad(add(rivals[1]!, 1, 'brno'), 'plzen', 2 * hour);
  onTheRoad(add(rivals[1]!, 2, 'rostock'), 'magdeburg', 4 * hour);
  s.news.sort((a, b) => b.at - a.at);
  s.news.forEach((n, i) => { n.id = s.lastId - i; });
  return s;
}

/** A city shows its freight only while a truck of the player is there or on its way. */
export const visibleCities = (trucks: Truck[]): Set<string> => new Set(trucks.map((t) => t.cityId ?? t.trip!.to));

/** How a truck could take an offer. */
export type Fit =
  | { kind: 'now' }
  /** The truck arrives where the load waits. */
  | { kind: 'next'; from: number }
  /** The truck stands in another city and has to drive there without pay. */
  | { kind: 'away'; city: string }
  | { kind: 'busy'; reason: string };

export function fitOf(truck: Truck, f: Freight): Fit {
  if (truck.cityId) return truck.cityId === f.from ? { kind: 'now' } : { kind: 'away', city: truck.cityId };
  if (truck.next) return { kind: 'busy', reason: 'Has a next load' };
  const { to, arrivesAt } = truck.trip!;
  return to === f.from ? { kind: 'next', from: arrivesAt } : { kind: 'busy', reason: `Drives to ${cityName(to)}` };
}

/** The truck that can start soonest. */
export function bestTruck(trucks: Truck[], f: Freight): Truck {
  const rank = (t: Truck) => ['now', 'next', 'away', 'busy'].indexOf(fitOf(t, f).kind);
  return trucks.toSorted((a, b) => rank(a) - rank(b) || roadTo(a, f) - roadTo(b, f))[0]!;
}
const roadTo = (t: Truck, f: Freight) => (t.cityId && t.cityId !== f.from ? roadBetween(t.cityId, f.from).meters : 0);
