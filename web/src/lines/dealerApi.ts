import { type How, type Offered, request } from '../api';
import type { Line, LineEnergy, LineLook } from './api';

/** Trains, planes and boats can be paid in a third way, too. */
export type CarrierHow = How | 'half';
/** Half of the price now, and the rest in payments. `fee` is how much dearer that is in all. */
export interface HalfNow { now: number; payment: number; everyDays: number; payments: number; fee: number }
/** From the dealer, for a company with few trucks that wants to buy. In real weeks, measured with whole companies. Null is "not for a long time". */
export interface Advice { /** With its vans. */ trucks: number; weeks: number | null; better: 'lease' | 'half' | 'trucks'; betterWeeks: number | null }

/** A train, a plane or a boat that a company can get. The first fields are those of a truck. */
export interface OfferedCarrier extends Pick<Offered, 'price' | 'valueAfterYear' | 'isUsed' | 'lease' | 'upkeepPerKm'> {
  id: string;
  type: Line['kind'];
  line: Line['id'];
  name: string;
  energyPer100Km: { amount: number; unit: LineEnergy['unit'] };
  maxLoads: number;
  /** Of a plane, with its fuel. */
  maxTonnes: number;
  slowKmh: number;
  fastKmh: number;
  /** Null for a locomotive. */
  tank: number | null;
  /** The water that a boat needs without a load. Null for the others. */
  leastCm: number | null;
  /** Waves of this height are a storm for a ship, in metres. And so much ice it breaks alone. Missing or null for the others. */
  mostWaves?: number | null;
  iceCm?: number | null;
  /** Where one can get it. */
  stops: string[];
  /** As it comes from the factory. */
  usual: LineLook;
  /** Both are missing on an older server. */
  half?: HalfNow | null;
  advice?: Advice | null;
  /** It does not fit to this line: about how many loads go along on a full trip, and how many percent each of them costs more than with the best one there. Missing on an older server. */
  dear?: { loads: number; more: number } | null;
}

/** Null where the server sells none. */
export async function getCarrierDealer(): Promise<{ models: OfferedCarrier[] } | null> {
  const res = await fetch('/api/carrier-dealer');
  return res.status === 404 ? null : request<{ models: OfferedCarrier[] }>('/api/carrier-dealer');
}
export interface CarrierWish { model: string; how: CarrierHow; name: string; stop: string; /** Two lines can share a stop, so it says for which one. */ line: Line['id']; /** What is due at once. */ price: number }
export const getCarrier = (wish: CarrierWish, key: string) => request<{ id: number }>('/api/carriers', { ...wish, key });
export const sellCarrier = (id: number, key: string) => request<unknown>(`/api/carriers/${id}/sell`, { key });
export const returnCarrier = (id: number, key: string) => request<unknown>(`/api/carriers/${id}/return`, { key });
export const payOff = (id: number, price: number, key: string) => request<unknown>(`/api/carriers/${id}/pay-off`, { price, key });
/** Only the payments that are late. */
export const payMissed = (id: number, price: number, key: string) => request<unknown>(`/api/carriers/${id}/pay-missed`, { price, key });
