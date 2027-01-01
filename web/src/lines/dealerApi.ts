import { type How, type Offered, request } from '../api';
import type { Line, LineEnergy, LineLook } from './api';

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
  /** Where one can get it. */
  stops: string[];
  /** As it comes from the factory. */
  usual: LineLook;
}

/** Null where the server sells none. */
export async function getCarrierDealer(): Promise<{ models: OfferedCarrier[] } | null> {
  const res = await fetch('/api/carrier-dealer');
  return res.status === 404 ? null : request<{ models: OfferedCarrier[] }>('/api/carrier-dealer');
}
export interface CarrierWish { model: string; how: How; name: string; stop: string; /** What is due at once. */ price: number }
export const getCarrier = (wish: CarrierWish, key: string) => request<{ id: number }>('/api/carriers', { ...wish, key });
export const sellCarrier = (id: number, key: string) => request<unknown>(`/api/carriers/${id}/sell`, { key });
export const returnCarrier = (id: number, key: string) => request<unknown>(`/api/carriers/${id}/return`, { key });
