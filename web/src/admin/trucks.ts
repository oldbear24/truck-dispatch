import { clock, plural } from '../format';
import { cargoName } from '../freight';
import type { PlayerTruck } from './api';

/** Where a truck is and what it does. */
export function truckText({ city, trip }: PlayerTruck, cityName: (id: string) => string): string {
  if (trip) return `On the road from ${cityName(trip.from)} to ${cityName(trip.to)}, ${trip.cargo === null ? 'empty' : `with ${cargoName(trip.cargo).toLowerCase()}`}. Arrives at ${clock(trip.arrivesAt)}.`;
  return city === null ? 'Nowhere' : `Stands in ${cityName(city)}`;
}

/** All trucks of a company in a few words. */
export function fleetText(trucks: PlayerTruck[], cityName: (id: string) => string): string {
  const [only] = trucks;
  if (trucks.length === 1 && only) return only.trip ? `Truck drives to ${cityName(only.trip.to)}` : only.city === null ? 'Truck is nowhere' : `Truck in ${cityName(only.city)}`;
  const driving = trucks.filter((t) => t.trip).length;
  return `${plural(trucks.length, 'truck')}, ${driving} on the road`;
}
