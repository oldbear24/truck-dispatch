import type { Carrier, Line } from './api';
import { metersAt } from './way';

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

const kinds: Record<Line['kind'], string> = { train: 'Train', plane: 'Plane', boat: 'Boat' };
/** Such as "Train 1, on its way to Billwerder rail terminal". */
export function signText({ number, stop, trip }: Pick<Carrier, 'number' | 'stop' | 'trip'>, { kind, stops, alternate }: Pick<Line, 'kind' | 'stops' | 'alternate'>, isMoving: boolean): string {
  const nameOf = (id: string | null) => [...stops, ...(alternate ? [alternate] : [])].find((s) => s.id === id)?.name ?? 'an unknown place';
  const name = `${kinds[kind]} ${number}`;
  if (trip?.hold) return `${name}, circles and waits for better weather at ${nameOf(trip.to)}`;
  // It flies on in circles while something is wrong.
  if (trip?.state === 'underway' && kind === 'plane') return `${name}, on its way to ${nameOf(trip.endsAt ?? trip.to)}`;
  if (trip?.state === 'underway') return `${name}, ${isMoving ? 'on its way' : 'stands still on its way'} to ${nameOf(trip.to)}`;
  return `${name}, at ${nameOf(trip?.from ?? stop)}`;
}
