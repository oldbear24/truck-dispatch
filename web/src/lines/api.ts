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
}
export interface LineStop { id: string; place: string; city: string; name: string; at: LngLat }
export interface CarrierModel { id: string; name: string; price: number; maxLoads: number; maxTonnes: number; emptyTonnes: number; fastKmh: number; slowKmh: number }
export interface Carrier { id: number; number: number; model: string; /** Null on the way. */ stop: string | null; trip: CarrierTrip | null }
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
}
export interface Emergency {
  kind: string;
  at: number;
  decideUntil: number;
  meters: number;
  choices: { id: string; price: number; lasts: number }[];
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
  hire: { first: Hire; last: Hire };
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
  arrivesAt: number | null;
}

/** Null where the server has no lines, which is so everywhere but in the test game. */
export async function getLines(): Promise<Lines | null> {
  const res = await fetch('/api/lines');
  return res.status === 404 ? null : request<Lines>('/api/lines');
}
