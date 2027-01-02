import type { WagonKind } from '../garage';
import type { Carrier, Line, LineOrder } from './api';
import { metersAt, type Way, wayOf } from './way';

/** Where a carrier is, in metres from the first stop, and whether it looks to the first stop. */
export function whereIs({ stop, trip }: Pick<Carrier, 'stop' | 'trip'>, { stops, meters }: Pick<Line, 'stops' | 'meters'>, now: number): { meters: number; isBack: boolean; isMoving: boolean } {
  const isSecond = (id: string | null) => id === stops[1].id;
  if (!trip || now < trip.departsAt) {
    const at = trip?.from ?? stop;
    return { meters: isSecond(at) ? meters : 0, isBack: isSecond(at), isMoving: false };
  }
  const part = trip.parts.findLast((p) => p.startsAt <= now);
  return { meters: metersAt(trip.parts, now), isBack: isSecond(trip.from), isMoving: !!part && now < part.endsAt && part.fromMeters !== part.toMeters };
}

const sheltered = new WeakMap<Line, Line>();
/** A ship can go behind the islands, and then the metres of its trip count along that way. For everybody else, this is the line itself. */
export function lineFor(line: Line, isSheltered: boolean | undefined): Line {
  if (!isSheltered || !line.sea) return line;
  let other = sheltered.get(line);
  if (!other) { const { points, meters } = line.sea.sheltered; sheltered.set(line, other = { ...line, points, meters }); }
  return other;
}
/** The same for the trip that it has now. */
export const lineOf = (line: Line, { trip }: Pick<Carrier, 'trip'>): Line => lineFor(line, trip?.way === 'sheltered');
const ways = new WeakMap<Line, Way>();
/** The way of a line, made only once. */
export function wayOfLine(line: Line): Way {
  let way = ways.get(line);
  if (!way) ways.set(line, way = wayOf(line.points, line.meters));
  return way;
}

/** Every kind of freight has its own colour of container. */
const paints: Readonly<Record<string, string>> = {
  pallets: '#b98146', beverages: '#2f9e8f', paper: '#e9dfc3', furniture: '#8d5bb0', food: '#d9552f',
  steel: '#8893a0', car_parts: '#3d6fb5', machinery: '#f0b429', grain: '#dcc25a', timber: '#7c5a33',
  containers: '#b5342f', frozen_food: '#4aa3c7', fish: '#567fa3', coal: '#3b4046', sand: '#cfa568',
  plants: '#4e9a5b', salt: '#f3f5f7',
  parcels: '#c98a1b', dairy: '#cfe6f2', sea_goods: '#2b4c7e', building_material: '#a4503a', cooled_food: '#6fae3f',
  potatoes: '#9b7b3c', heating_material: '#6b2f2a',
  // For vans and planes. None is yellow or orange, because the fuel in the flight plan is.
  small_parcels: '#5b8def', flowers: '#e27bb1', medicine: '#e9f1f4', tools: '#7f8f9c', spare_parts: '#3fa37a',
  bread: '#a9744f', ship_supplies: '#31588f',
};
/** For one that is new, so that it always gets the same. */
const others = ['#c9402f', '#2f6fb0', '#e08a2c', '#3f8f5a', '#7a4b8c', '#4f8f95'] as const;
export const paintOf = (cargo: string): string => paints[cargo] ?? others[[...cargo].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7) % others.length]!;

/** The colours of the wagons, in their order. */
export function wagonsOf({ trip }: Pick<Carrier, 'trip'>, { orders }: Pick<Line, 'orders'>): string[] {
  const cargo = new Map(orders.flatMap((o) => o.items.map((item) => [item.id, o.cargo] as const)));
  return trip?.loads.map((id) => paintOf(cargo.get(id) ?? '')) ?? [];
}
/** The wagon that an order needs. An older server does not say it, and then all of them carry containers, as before. */
export const wagonFor = ({ wagon }: Pick<LineOrder, 'wagon'>): WagonKind => wagon ?? 'container';
/** Which wagons they are, in the same order. */
export function wagonKindsOf({ trip }: Pick<Carrier, 'trip'>, { orders }: Pick<Line, 'orders'>): WagonKind[] {
  const kinds = new Map(orders.flatMap((o) => o.items.map((item) => [item.id, wagonFor(o)] as const)));
  return trip?.loads.map((id) => kinds.get(id) ?? 'container') ?? [];
}
