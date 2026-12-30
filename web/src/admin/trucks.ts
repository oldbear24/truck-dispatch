import { clock, plural } from '../format';
import { cargoName } from '../freight';
import { stopText } from '../road/stops';
import { typesOf } from '../vehicles';
import type { PlayerTruck } from './api';

/** Where a vehicle is and what it does. */
export function truckText({ city, trip, stop }: PlayerTruck, cityName: (id: string) => string): string {
  if (trip) return `${trip.from === trip.to ? `On the road in and around ${cityName(trip.to)}` : `On the road from ${cityName(trip.from)} to ${cityName(trip.to)}`}, ${trip.cargo === null ? 'empty' : `with ${cargoName(trip.cargo).toLowerCase()}`}. Arrives at ${clock(trip.arrivesAt)}.`;
  if (stop) return `Stands at the road, at ${stopText(stop)}`;
  return city === null ? 'Nowhere' : `Stands in ${cityName(city)}`;
}

/** All vehicles of a company in a few words. */
export function fleetText(trucks: PlayerTruck[], cityName: (id: string) => string): string {
  const [only] = trucks;
  if (trucks.length === 1 && only) return only.trip ? `${only.name} drives to ${cityName(only.trip.to)}` : only.stop ? `${only.name} at the road` : only.city === null ? `${only.name} is nowhere` : `${only.name} in ${cityName(only.city)}`;
  const driving = trucks.filter((t) => t.trip).length;
  const counts = typesOf(trucks).map((v) => plural(trucks.filter((t) => t.type === v).length, v)).join(', ');
  return counts ? `${counts}, ${driving} on the road` : 'No vehicles';
}
