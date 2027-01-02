// Old trucks from barns, as in barn.go. Example data for them are in `dev/fakeUsed.ts`.
import { request, Unknown } from '../api';
import type { FindKind } from '../garage/carriers/found';
import type { Line } from '../lines/api';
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
  /** The yard to which it goes, or where it stands. Null before the purchase. */
  yard: number | null;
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

/** The same for a train, a plane or a boat, as in carrier_finds.go. It is restored at a stop, so nobody needs a yard. */
export interface CarrierFind extends Omit<Find, 'yard' | 'shape' | 'known' | 'barn' | 'steps' | 'work' | 'truckId'> {
  type: FindKind;
  line: Line['id'];
  /** Where it goes, and stays until it drives. */
  stop: string;
  shape: 'long' | 'wings' | 'hull';
  known: { model: string; name: string; sign: string } | null;
  barn: { isCovered?: boolean; done: readonly string[] };
  steps: { step: string; price: number; hours: number }[];
  work: { step: string; startedAt: number; endsAt: number } | null;
  carrierId: number | null;
}
export type AnyFind = Find | CarrierFind;
export const isCarrierFind = (find: AnyFind): find is CarrierFind => 'line' in find;
/** One word for a find that no other one has. Trucks and carriers are counted apart. */
export const keyOf = (find: AnyFind): string => (isCarrierFind(find) ? `carrier-${find.id}` : String(find.id));
const placeOf = (find: AnyFind) => `/api/${isCarrierFind(find) ? 'carrier-finds' : 'barn'}/${find.id}`;

export const getFinds = () => request<Find[]>('/api/barn');
/** None on an older server. */
export const getCarrierFinds = () => request<CarrierFind[]>('/api/carrier-finds').catch((e: unknown): CarrierFind[] => { if (e instanceof Unknown) return []; throw e; });
export const takeHome = (find: AnyFind, price: number, key: string) => request<AnyFind>(`${placeOf(find)}/buy`, { price, key });
/** Pulls the blanket away. */
export const uncover = (find: AnyFind) => request<AnyFind>(`${placeOf(find)}/uncover`, {});
export const restore = (find: AnyFind, step: string, price: number, key: string) => request<AnyFind>(`${placeOf(find)}/restore`, { step, price, key });
