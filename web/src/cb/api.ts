import { request } from '../api';
import type { Plate } from '../plates/plate';

// The CB radio, as in section 5 of its contract. It has nothing to do with `radio`, which are the warnings of weight checks.

export type SayId = 'thanks' | 'goodTrip' | 'jam' | 'brokenDown' | 'niceTruck' | 'goodNight';

export interface CbLine {
  /** The same when the page asks again. */
  id: string;
  /** Can lie a few seconds ahead. It is said then. */
  at: number;
  /** A driver of the game, another player, or this company. */
  from: { kind: 'driver' | 'company' | 'own'; name: string; plate: Plate | null };
  text: string;
}

export interface Cb {
  /** What was said near the vehicle in the last minute, the oldest first. */
  lines: CbLine[];
  /** When to ask again. Null if nothing will come, such as in a museum. */
  nextAt: number | null;
  /** The sentences of the player. A warning can only be said where it is true. */
  say: { id: SayId; text: string; canSay: boolean }[];
  /** The company can talk again from then on. Null if it can now. */
  sayAt: number | null;
  /** True warnings of the company for which a driver has said thank you. */
  thanked: number;
}

/** Without a vehicle, there is only the number of warnings. */
export const getCb = (vehicle?: number) => request<Cb>(vehicle === undefined ? '/api/cb' : `/api/cb?vehicle=${vehicle}`);
export const sayOnCb = (vehicle: number, say: SayId, key: string) => request<Cb>('/api/cb', { vehicle, say, key });
