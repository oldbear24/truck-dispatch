import { request } from '../api';
import type { Line } from './api';

/** A part of the river, in metres of the line. `leastCm` is there whatever the weather does, and `depthCm` is what people expect. Away from the shallow place, both are only about right. */
export interface Stretch { from: number; to: number; depthCm: number; leastCm: number }
export interface RiverDay { day: number; startsAt: number; sure: 'now' | 'tomorrow' | 'later'; /** At the shallow place. */ cm: number; isFlood: boolean; /** So little water that boats take the lock beside the river. */ isLockNeeded: boolean; stretches: readonly Stretch[] }
export interface RiverLock { name: string; meters: number; /** False for one that boats only need when the water is low. */ isAlways: boolean; takesMs: number; waitMs: number }
/** An own boat with a trip, as it is loaded. `crossesAt` is when it comes past the shallow place. */
export interface RiverBoat { carrierId: number; tripId: number; needsCm: number; tonnes: number; crossesAt: number | null }
export interface RiverMap { shallow: { name: string; meters: number }; days: readonly RiverDay[]; locks: readonly RiverLock[]; boats: readonly RiverBoat[] }

export const getRiver = (line: Line['id']) => request<RiverMap>(`/api/lines/${line}/water`);
