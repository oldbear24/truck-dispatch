// Old trucks from barns, as in barn.go. Example data for them are in `dev/fakeUsed.ts`.
import { request } from '../api';
import type { Barn, RestoreStep } from '../garage/catalogue/barn';
import type { VehicleId } from '../garage/catalogue/vehicles';
import type { Plate } from '../plates/plate';

export interface Find {
  id: number;
  /** `heard` until the player has bought it, `coming` on its way to the yard, and `here` until it drives again. */
  state: 'heard' | 'coming' | 'here';
  /** Who has told about it. Null for a letter. */
  from: { name: string; age: number; face: number } | null;
  words: string;
  city: string;
  price: number;
  /** While it is only heard of: how long the farmer waits. */
  until: number | null;
  /** Game hours of the way to the yard. */
  wayHours: number;
  /** The yard to which it goes, or where it stands. Null before the purchase, and missing on an older server. */
  yard?: number | null;
  /** On its way. */
  arrivesAt: number | null;
  /** How it looks under its blanket. Nothing else about it is told before the blanket is gone. */
  shape: 'long' | 'round';
  /** Null until then. */
  known: { model: VehicleId; name: string; plate: Plate | null } | null;
  barn: Barn;
  /** What each open step costs, and how many game hours it takes. None while it is covered. */
  steps: { step: RestoreStep; price: number; hours: number }[];
  work: { step: RestoreStep; startedAt: number; endsAt: number } | null;
  /** Why the work cannot begin now, such as "you need a workshop". Null if it can. */
  why: string | null;
  /** The vehicle that it has become, when it drives again. */
  truckId: number | null;
}

export const getFinds = () => request<Find[]>('/api/barn');
export const takeHome = (id: number, price: number, key: string) => request<Find>(`/api/barn/${id}/buy`, { price, key });
/** Pulls the blanket away. */
export const uncover = (id: number) => request<Find>(`/api/barn/${id}/uncover`, {});
export const restore = (id: number, step: RestoreStep, price: number, key: string) => request<Find>(`/api/barn/${id}/restore`, { step, price, key });
