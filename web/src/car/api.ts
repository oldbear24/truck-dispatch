import { type Leg, request, type Segment } from '../api';
import type { FerryTrip } from '../ferry/ferries';
import type { CarModelId } from '../garage/cars/look';
import type { Plate } from '../plates/plate';

// The small car of the owner. It is no vehicle of the company: nobody else drives it, it takes no loads, and it goes anywhere on the map.

/** A place beside a road. `name` is that of the nearest known one, such as "near Louny". */
export interface CarPlace { lon: number; lat: number; name: string }
export interface CarColours { main: string; second: string }
export interface CarTrip {
  id: number; from: CarPlace; to: CarPlace; legs: Leg[]; segments: Segment[]; meters: number; departedAt: number; arrivesAt: number; cost: number; ferries?: FerryTrip[] | null;
  /** It has turned around, and `to` is where it came from. */
  isBack: boolean;
}
export interface Car {
  id: number; model: CarModelId; name: string; plate: Plate; look: CarColours; meters: number; since: number;
  /** What the dealer pays now. */
  value: number;
  /** Null while it drives. */
  at: CarPlace | null;
  trip: CarTrip | null;
}
export interface NewCar { model: CarModelId; price: number; litresPer100Km: number }
export interface UsedCar { id: string; model: CarModelId; price: number; km: number; years: number; until: number }
export type JobKind = 'papers' | 'part' | 'driver' | 'truck' | 'land';
export interface CarJob {
  id: string; kind: JobKind; state: 'open' | 'toStart' | 'toGoal' | 'done' | 'gone';
  /** Null for one with only a goal, which nobody pays. */
  from: CarPlace | null; to: CarPlace; pays: number; until: number | null;
  /** The used truck to look at. */
  ad: number | null;
  /** The place for a yard. */
  site: string | null;
  /** What one knows afterwards. */
  tells: string[] | null;
}
export interface OwnerCar {
  car: Car | null;
  /** Only without a car. */
  offers: { new: NewCar[]; used: UsedCar[] } | null;
  /** For other colours. A name is free. */
  lookPrice: number;
  /** Those that one can take now, the one that is taken, and the last one that has ended. */
  jobs: CarJob[]; job: CarJob | null; lastJob: CarJob | null;
  /** Where the owner has been, so he can buy a yard there. */
  cities: string[];
}
export type SightKind = 'castle' | 'lake' | 'mountain' | 'racetrack' | 'city' | 'special';
export interface Sighting { id: string; name: string; kind: SightKind; lon: number; lat: number; /** When the owner was there. Null before that. */ at: number | null }
export interface CarQuote {
  id: string; to: CarPlace; meters: number; /** If it leaves now. */ arrivesAt: number; legs: Leg[]; segments: Segment[];
  cost: { fuel: number; wear: number; /** Missing without one. */ ferry?: number; sum: number }; litres: number; ferries?: FerryTrip[] | null;
  /** What one sees there for the first time. */
  seen: Sighting[];
  /** Why it cannot go there. */
  why: string | null;
  until: number;
}

/** Null with an older server, which has no cars. */
export async function getCar(): Promise<OwnerCar | null> {
  const res = await fetch('/api/car');
  return res.status === 404 ? null : request<OwnerCar>('/api/car');
}
export const getSeen = () => request<Sighting[]>('/api/car/seen');
export interface CarWish { model?: CarModelId; usedId?: string; name: string; look: CarColours; price: number }
export const buyCar = (wish: CarWish, key: string) => request<{ id: number }>('/api/car', { ...wish, key });
export const sellCar = (price: number, key: string) => request<{ amount: number }>('/api/car/sell', { price, key });
export const paintCar = (name: string, look: CarColours, price: number, key: string) => request<unknown>('/api/car/look', { name, look, price, key });
/** At most some of them in a minute. */
export const quoteCar = (lon: number, lat: number) => request<CarQuote>('/api/car/quote', { lon, lat });
export const driveCar = (quote: string, price: number, key: string) => request<unknown>('/api/car/drive', { quote, price, key });
export const turnCar = (key: string) => request<unknown>('/api/car/turn', { key });
export const takeJob = (id: string, key: string) => request<unknown>(`/api/car/jobs/${encodeURIComponent(id)}/take`, { key });
export const giveUpJob = (id: string, key: string) => request<unknown>(`/api/car/jobs/${encodeURIComponent(id)}/give-up`, { key });
