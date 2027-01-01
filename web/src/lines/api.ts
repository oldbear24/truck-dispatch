import { request } from '../api';
import type { LngLat } from '../map/style';
import type { LinePart } from './way';

// Own trains, later planes and boats. The forms are in the contract `first-lines-contract.md`. Money in cents, times in Unix milliseconds, metres from the first stop.

export interface Lines { lines: Line[] }
export interface Line {
  id: 'rail' | 'air' | 'river';
  kind: 'train' | 'plane' | 'boat';
  stops: [LineStop, LineStop];
  meters: number;
  points: LngLat[];
  models: CarrierModel[];
  departures: number[];
  closesMs: number;
  carriers: Carrier[];
  offers: LineOrder[];
  orders: LineOrder[];
  /** The other airport, where a plane lands when it cannot land at its goal. Missing or null for the others. */
  alternate?: LineStop | null;
  /** Only for a river. */
  water?: LineWater | null;
  /** What does the first and the last kilometres. Missing means trucks. */
  vehicle?: 'truck' | 'van';
}
export interface LineStop { id: string; place: string; city: string; name: string; at: LngLat }
export interface CarrierModel { id: string; name: string; price: number; maxLoads: number; maxTonnes: number; emptyTonnes: number; fastKmh: number; slowKmh: number; /** Only for a plane. `emptyTonnes` above is 0 then. */ air?: { emptyTonnes: number; tankKg: number; kgPerMinute: number } | null; /** Only for a boat: how deep it lies when it is empty, and what each centimetre more carries. */ water?: { emptyCm: number; tonnesPerCm: number } | null }
export interface Carrier { id: number; number: number; model: string; /** Null on the way. */ stop: string | null; trip: CarrierTrip | null; /** It is being repaired until then. */ busyUntil?: number | null; /** How the trip before has ended. */ last?: LastTrip | null }
/** `why` is null if it came to its goal. With a storm at the start it never left. */
export interface LastTrip { from: string; to: string; endsAt: string; why: 'fog' | 'storm' | 'engineFire' | 'stormAtStart' | 'lowWaterAtStart' | null; at: number }
export interface CarrierTrip {
  id: number;
  from: string;
  to: string;
  state: 'planned' | 'underway';
  departsAt: number;
  arrivesAt: number;
  /** Ids of the loads, in the order of the wagons. */
  loads: number[];
  tonnes: number;
  cost: number;
  parts: LinePart[];
  emergency: Emergency | null;
  fuelKg?: number | null;
  /** Where it really ends: after a fire or in bad weather at another stop than `to`. */
  endsAt?: string;
  /** It circles over its goal. `until` is when its fuel for waiting ends, and not when the fog does. */
  hold?: { kind: 'fog' | 'storm' | 'shallow'; since: number; until: number } | null;
}
/** The river on one day of the game. Today and tomorrow are certain. */
export interface Water {
  day: number;
  cm: number;
  level: 'low' | 'normal' | 'high';
  /** So much a boat can carry then, without its own weight. */
  mostTonnes: number;
  sure: 'now' | 'tomorrow' | 'later';
  /** Why it is not as on the day before. */
  because?: 'rain' | 'melt' | 'drought' | 'usual' | null;
  /** Since the day before, in centimetres. */
  change?: number;
  /** Where it has rained or snow has melted on the day before. */
  regions?: ('bohemia' | 'saxony')[];
  /** When this day begins, in real time. */
  startsAt?: number;
}
export interface LineWater { today: Water; /** The three days after it. */ next: Water[]; shallow: { name: string; meters: number } }
export interface WaterRisk { kind: 'shallow' | 'lowWaterAtStart' | 'engineTrouble'; chance: number; costsAtMost: number; lateAtMost: number }
/** What a plan for a boat has more than one for a train. */
export interface RiverQuote {
  water: { start: Water; needsCm: number; /** What could still be loaded. */ roomTonnes: number; crossesAt: number; crossing: Water; /** With so much, it passes the shallow place whatever the weather does. */ safeTonnes: number } | null;
  risks: WaterRisk[];
}
/** The weather as far as one knows it. */
export interface Outlook { kind: string; day: number; sure: 'now' | 'tomorrow' | 'later' }
/** What can happen on a flight: how likely of 100, how likely it still lands at its goal then, and the most that it costs and how late it can get. */
export interface Risk { kind: 'fog' | 'storm' | 'stormAtStart' | 'engineFire'; chance: number; lands: number | null; costsAtMost: number; lateAtMost: number }
/** What a flight plan has more than a quote for a train. */
export interface AirQuote {
  fuel: { kg: number; leastKg: number; mostKg: number; wayKg: number; reserveKg: number; waitsMs: number; /** For a real minute of waiting. */ kgPerMinute: number };
  weight: { tonnes: number; most: number };
  weather: { start: Outlook; goal: Outlook };
  risks: Risk[];
}
export interface Emergency {
  kind: string;
  at: number;
  decideUntil: number;
  meters: number;
  choices: { id: string; price: number; lasts: number; /** Where the plane lands then. */ endsAt?: string; /** And when. Missing on a server that does not say it. */ arrivesAt?: number }[];
  safe: string;
  chosen: string | null;
  goesOnAt: number | null;
}
export interface Hire { price: number; meters: number; lasts: number }
export interface LineOrder {
  id: number;
  from: string;
  to: string;
  fromPlace: string;
  toPlace: string;
  cargo: string;
  loads: number;
  /** Of one load. */
  tonnes: number;
  pay: number;
  expiresAt: number;
  dueMs: number;
  dueAt: number | null;
  state: 'open' | 'taken' | 'done' | 'givenBack';
  hire: { first: Hire; last: Hire; /** From the other airport to the customer. */ brno?: Hire };
  giveBackFee: number;
  items: LineLoad[];
  paid: number | null;
  penalty: number | null;
}
export interface LineLoad {
  id: number;
  state: 'atCustomer' | 'toStop' | 'inStore' | 'onCarrier' | 'inFarStore' | 'toCustomer' | 'delivered';
  by: 'own' | 'hired' | null;
  freightId: number | null;
  carrier: number | null;
  /** In the store of the other airport, otherwise null or missing. */
  stop?: string | null;
  arrivesAt: number | null;
}

/** Null where the server has no lines, which is so everywhere but in the test game. */
export async function getLines(): Promise<Lines | null> {
  const res = await fetch('/api/lines');
  return res.status === 404 ? null : request<Lines>('/api/lines');
}

/** What a trip would be like. Asking changes nothing. */
export interface LineQuote {
  tonnes: number;
  kmh: number;
  cost: number;
  departsAt: number;
  arrivesAt: number;
  /** The orders that would be late. */
  late: number[];
  /** Why it is not possible. The numbers are there anyway. */
  why: string | null;
  /** The cost shared by all loads. Null without a load, and missing on a server that does not send it. */
  perLoad?: number | null;
}
export type BoatQuote = LineQuote & RiverQuote;
/** A plan for a flight: a quote as for a train, and what a plane has more. */
export type FlightQuote = LineQuote & AirQuote;
/** What the player has chosen for a trip. For a plane, `departsAt` can be null for "as soon as everything is loaded", and `fuelKg` for the least fuel. */
export interface TripWish { loads: readonly number[]; departsAt: number | null; fuelKg?: number | null; /** Only for a plane that stands at the other airport. */ to?: string }
export const quoteTrip = (carrier: number, wish: TripWish) => request<LineQuote>(`/api/carriers/${carrier}/quote`, wish);
export const planTrip = (carrier: number, wish: TripWish, price: number, key: string) => request<unknown>(`/api/carriers/${carrier}/trips`, { key, ...wish, price });
export const cancelTrip = (carrier: number, key: string) => request<unknown>(`/api/carriers/${carrier}/trips/cancel`, { key });
export const chooseWay = (carrier: number, choice: string, price: number, key: string) => request<unknown>(`/api/carriers/${carrier}/choice`, { key, choice, price });
export const buyCarrier = (line: Line['id'], model: string, stop: string, price: number, key: string) => request<unknown>(`/api/lines/${line}/carriers`, { key, model, stop, price });
export const takeOrder = (order: number, key: string) => request<unknown>(`/api/line-orders/${order}/take`, { key });
export const giveOrderBack = (order: number, price: number, key: string) => request<unknown>(`/api/line-orders/${order}/give-back`, { key, price });
export const hireTrucks = (loads: readonly number[], price: number, key: string) => request<unknown>('/api/line-loads/hire', { key, loads, price });
