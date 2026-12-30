import { trailerLike } from '../garage/catalogue/trailers';
import { isRestored } from '../garage/catalogue/barn';
import { modelOf, type Vehicle, type VehicleId } from '../garage/catalogue/vehicles';
import { type Kind, type Measures, type Mover, sizes, trucks } from './plan';

/** A vehicle of the player, as the yard needs it. */
export interface YardVehicle {
  id: number;
  number: number;
  /** It stands in the home city, so it is parked in the yard. */
  isHome: boolean;
  /** A truck if it is missing. */
  kind?: Mover;
  /** Such as Božena. Otherwise the yard calls it by its number. */
  name?: string;
  /** For a small screen, instead of its number. */
  short?: string;
  /** How it looks in the garage. Without it, it is one of the vehicles that every company has. */
  vehicle?: Vehicle;
  /** What a truck pulls now, and null for nothing. If it is missing, the truck gets a curtainsider in its own colours. */
  trailer?: Vehicle | null;
  /** On the day when it has got a badge: its kilometres, such as 100000. While it stands in the yard, there is a small feast in front of it. */
  feast?: number;
}

/** A trailer that stands in the yard without a truck. */
export interface YardTrailer {
  id: number;
  number: number;
  /** Otherwise the yard calls it by its number. */
  name?: string;
  vehicle: Vehicle;
}

/** Everything that has a place in the yard, or needs one. */
export interface Parked extends Omit<YardVehicle, 'kind'> { kind?: Kind }

/** Trailers have ids of their own, so they are below zero here. The same again gives back the id. */
export const apart = (id: number) => -1 - id;

export const withTrailers = (vehicles: readonly YardVehicle[], trailers: readonly YardTrailer[]): Parked[] =>
  [...vehicles, ...trailers.map((trailer) => ({ ...trailer, id: apart(trailer.id), kind: 'trailer' as const, isHome: true }))];

/** What the yard needs to build a vehicle. */
export interface Model { kind: Kind; vehicle: Vehicle; /** Behind a truck. */ trailer: Vehicle | null; feast?: number }
export type Models = ReadonlyMap<number, Model>;

const inherited: Record<Mover, Vehicle> = { truck: { model: 'bozena' }, van: { model: 'flea' } };

/** The trailer behind a truck when nobody says which one it is. It wears the colours of the truck. Vans have none. */
export const trailerOf = (vehicle: Vehicle): Vehicle | null => (trucks.has(vehicle.model) && isRestored(vehicle) ? trailerLike('curtain', vehicle) : null);

/** Grandfather's van is smaller than the others. */
const flea: Measures = { x: 2.35, y: 2.3, z: 0.95 };
/** A truck without a trailer stands at the front of its place. */
const alone: Measures = { x: 3.1, y: 3.5, z: 1.3, ahead: 3.2 };
/** Trailers that are lower than the others. */
const heights: Partial<Record<VehicleId, number>> = { tipper: 3.15, container: 1.3, flatbed: 2.5, lowloader: 2 };

export function sizeOf({ vehicle: { model, cargo }, trailer }: Pick<Model, 'vehicle' | 'trailer'>): Measures {
  if (model === 'flea') return flea;
  if (trucks.has(model)) return trailer ? sizes.truck : alone;
  if (modelOf(model).kind !== 'trailer') return sizes.van;
  return { ...sizes.trailer, y: (cargo !== 'container' && heights[model]) || sizes.trailer.y };
}

export const words: Record<Kind, string> = { truck: 'Truck', van: 'Van', trailer: 'Trailer' };
/** Such as "Božena" or "Truck 3". */
export const nameOf = ({ kind = 'truck', number, name }: Pick<Parked, 'kind' | 'number' | 'name'>) => name ?? `${words[kind]} ${number}`;

export const modelsOf = (all: readonly Parked[]): Models => new Map(all.map(({ id, kind = 'truck', vehicle: known, trailer, feast }) => {
  const vehicle = known ?? inherited[kind === 'van' ? 'van' : 'truck'];
  return [id, { kind, vehicle, trailer: trailer && trucks.has(vehicle.model) && isRestored(vehicle) ? trailer : trailer === undefined ? trailerOf(vehicle) : null, ...(feast && { feast }) }];
}));
