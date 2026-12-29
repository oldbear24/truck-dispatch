import { createContext, useContext } from 'react';
import type { FuelAmount, FuelBuy, FuelChoice, FuelOption, FuelPrices, Leg, Segment, Trip, TripFuel, Truck } from '../api';
import { stageAt } from '../progress';

// Everything here also works with a server from before fuel: then there are no prices, and no vehicle has a tank.

/** The prices of today. Null until they are loaded, and with a server that knows none. */
export const Fuel = createContext<FuelPrices | null>(null);
export const useFuel = () => useContext(Fuel);

const between = (least: number, value: number, most: number) => Math.min(most, Math.max(least, value));

/** Which part of the road of a leg is done. A stop away from it does not count, because its fuel is counted at the end. */
function shareOf(segments: Segment[], leg: number, now: number): number {
  const drives = segments.filter((s) => s.kind === 'drive' && s.leg === leg && s.detour == null);
  const long = Math.max(0, ...drives.map((s) => s.driveTo));
  if (!long) return 0;
  const reached = drives.filter((s) => s.startsAt <= now).map((s) => s.driveFrom + (s.driveTo - s.driveFrom) * between(0, (now - s.startsAt) / (s.endsAt - s.startsAt || 1), 1));
  return Math.max(0, ...reached) / long;
}

type Burning = Pick<Trip, 'segments' | 'arrivesAt'> & { legs: Leg[]; meters: number };

/** What is in the tank at a moment of a trip. The server only tells what was in it at the start, and what the whole trip burns. */
export function litresAt({ legs, segments, meters, arrivesAt }: Burning, fuel: TripFuel, now: number): number {
  if (now >= arrivesAt || !segments.length) return now >= arrivesAt ? fuel.end : fuel.start;
  const at = segments[stageAt(segments, now)]!.leg;
  const driven = legs.reduce((sum, l, i) => sum + (i < at ? l.meters : i === at ? l.meters * shareOf(segments, i, now) : 0), 0);
  const whole = Math.max(1, meters, legs.reduce((sum, l) => sum + l.meters, 0));
  const pump = segments.filter((s) => s.kind === 'refuel');
  // A stage can be split where the plan was changed.
  const takes = pump.reduce((sum, s) => sum + s.endsAt - s.startsAt, 0);
  const filled = pump.reduce((sum, s) => sum + between(0, now - s.startsAt, s.endsAt - s.startsAt), 0) / (takes || 1);
  return between(0, fuel.start - (fuel.burns * driven) / whole + (fuel.stop?.litres ?? 0) * filled, fuel.tank);
}

/** What is in the tank of a vehicle now, or null if nobody knows. */
export function tankAt({ trip, fuel }: Pick<Truck, 'trip' | 'fuel'>, now: number): { litres: number; tank: number } | null {
  if (trip?.fuel) return { litres: Math.round(litresAt(trip, trip.fuel, now)), tank: trip.fuel.tank };
  return fuel ? { litres: fuel.litres, tank: fuel.tank } : null;
}

/** Litres that the driver had to buy on the way, because the trip burned more than there was. A little less can come from rounding. */
export function boughtOnTheWay({ start, burns, end, stop }: TripFuel): number {
  const missing = burns + end - start - (stop?.litres ?? 0);
  return missing > 2 ? missing : 0;
}

/** The part of an option that belongs to an amount. */
export const buyOf = (o: Pick<FuelOption, FuelAmount>, amount: FuelAmount): FuelBuy => o[amount];

/** What is chosen now: by the player, or else by the plan. */
export const choiceIn = (fuel: TripFuel, chosen: FuelChoice | null): FuelChoice => chosen ?? (fuel.stop ? { at: fuel.stop.at, amount: fuel.stop.amount } : { at: 'none', amount: 'full' });

/** An option whose numbers may not be known. */
export type Offer = Pick<FuelOption, 'at' | 'city' | 'stop' | 'price'> & Partial<Pick<FuelOption, 'arrivesAt' | 'isLate' | 'full' | 'needed'>>;
export interface Offers { options: Offer[]; canSkip: boolean; /** Undefined if nobody knows it. */ suggested?: string | null }

/**
 * What the player can choose for a load that is booked. Only a quote has all stations at the road. So here are the station of
 * the city where the trip begins, the place that is planned now, and nowhere.
 */
export function offersFor({ start, burns, tank, stop, chosen }: TripFuel, city: string | null, prices: FuelPrices | null): Offers {
  const saves = (litres: number, price: number) => ({ litres, saves: prices ? litres * (prices.usual - price) : 0 });
  const price = city === null ? undefined : prices?.cities[city]?.price;
  const options: Offer[] = [];
  if (stop?.at !== 'city' && city !== null && price !== undefined) options.push({ at: 'city', city, stop: null, price, full: saves(tank - start, price) });
  if (stop) options.push({ at: stop.at, city: stop.city, stop: stop.stop, price: stop.price, [stop.amount]: saves(stop.litres, stop.price) });
  return { options, canSkip: start >= burns, ...(!chosen && { suggested: stop?.at ?? null }) };
}

/** Cities by their price of today, the cheapest first. */
export type PriceSorting = 'price' | 'change' | 'name';
export interface CityPrice { id: string; name: string; country: string; price: number; change: number }
export function sortPrices(list: CityPrice[], by: PriceSorting): CityPrice[] {
  const compare: Record<PriceSorting, (a: CityPrice, b: CityPrice) => number> = { price: (a, b) => a.price - b.price, change: (a, b) => a.change - b.change || a.price - b.price, name: () => 0 };
  return list.toSorted((a, b) => compare[by](a, b) || a.name.localeCompare(b.name));
}

/** The average of each country, the cheapest first. The change is that since yesterday. */
export function byCountry(list: CityPrice[]): { country: string; price: number; change: number }[] {
  const mean = (cities: CityPrice[], of: (c: CityPrice) => number) => Math.round(cities.reduce((sum, c) => sum + of(c), 0) / cities.length);
  return [...new Set(list.map((c) => c.country))].map((country) => {
    const cities = list.filter((c) => c.country === country);
    return { country, price: mean(cities, (c) => c.price), change: mean(cities, (c) => c.change) };
  }).sort((a, b) => a.price - b.price);
}
