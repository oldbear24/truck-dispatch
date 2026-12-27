import { fittedOn } from '../garage/catalogue/rules';
import { modelOf, type Vehicle } from '../garage/catalogue/vehicles';
import { type Kind, trucks } from './plan';

/** A vehicle of the player, as the yard needs it. */
export interface YardVehicle {
  id: number;
  number: number;
  /** It stands in the home city, so it is parked in the yard. */
  isHome: boolean;
  /** A truck if it is missing. */
  kind?: Kind;
  /** Such as Božena. Otherwise the yard calls it by its number. */
  name?: string;
  /** How it looks in the garage. Without it, it is one of the vehicles that every company has. */
  vehicle?: Vehicle;
}

/** What the yard needs to build a vehicle. */
export interface Model { kind: Kind; vehicle: Vehicle }
export type Models = ReadonlyMap<number, Model>;

const inherited: Record<Kind, Vehicle> = { truck: { model: 'bozena' }, van: { model: 'flea' } };

/** The trailer behind a truck. Players have none of their own yet, so it wears the colours of the truck. Vans have none. */
export function trailerOf(vehicle: Vehicle): Vehicle | null {
  if (!trucks.has(vehicle.model)) return null;
  const { main, second, rims } = { ...modelOf(vehicle.model).paint, ...vehicle.paint };
  return { model: 'curtain', paint: { main, second, rims }, parts: { scheme: fittedOn(vehicle).scheme! }, dirt: vehicle.dirt ?? 0 };
}

/** Such as "Božena" or "Truck 3". */
export const nameOf = ({ kind = 'truck', number, name }: Pick<YardVehicle, 'kind' | 'number' | 'name'>) => name ?? `${kind === 'van' ? 'Van' : 'Truck'} ${number}`;

export const modelsOf = (vehicles: readonly YardVehicle[]): Models =>
  new Map(vehicles.map(({ id, kind = 'truck', vehicle }) => [id, { kind, vehicle: vehicle ?? inherited[kind] }]));
