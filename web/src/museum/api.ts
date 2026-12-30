// Who stands in the own museum. This is a proposal for the server, which does not have it yet: `dev/fakeUsed.ts` answers instead.
import { request, type Look, type VehicleType } from '../api';
import type { VehicleId } from '../garage/catalogue/vehicles';
import type { Plate } from '../plates/plate';

/** An own vehicle, with what visitors pay to see it. */
export interface Exhibit {
  id: number;
  name: string;
  model: VehicleId;
  type: VehicleType;
  look: Look;
  plate: Plate;
  /** In cents, for each visitor, on top of the entrance. */
  adds: number;
  /** Why, such as "only a few are left" or "it has driven 400,000 km for you". The most important one first. */
  because: string[];
  /** Why it cannot go in now, such as "it is on the road". Null if it can. */
  why: string | null;
}

export interface Museum {
  /** The vehicle on each stand, in their order, or null for a free one. */
  stands: (number | null)[];
  /** All own vehicles that are not leased, also those on the stands. */
  exhibits: Exhibit[];
  /** What every visitor pays to come in, in cents. */
  entrance: number;
  /** In a game day. */
  visitors: number;
  /** Of the building, for so many game days. */
  costs: number;
  billDays: number;
}

export const getMuseum = (yard: number) => request<Museum>(`/api/yards/${yard}/museum`);
/** Free, and at once. */
export const setStands = (yard: number, stands: (number | null)[], key: string) => request<Museum>(`/api/yards/${yard}/museum`, { stands, key }, 'PUT');
