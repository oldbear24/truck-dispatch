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

const paints = ['#c9402f', '#2f6fb0', '#e08a2c', '#3f8f5a', '#d9dde0', '#7a4b8c', '#4f8f95', '#b08a4a'] as const;
/** Every kind of freight has its own colour of container. */
export const paintOf = (cargo: string): string => paints[[...cargo].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7) % paints.length]!;

/** The colours of the wagons, in their order. */
export function wagonsOf({ trip }: Pick<Carrier, 'trip'>, { orders }: Pick<Line, 'orders'>): string[] {
  const cargo = new Map(orders.flatMap((o) => o.items.map((item) => [item.id, o.cargo] as const)));
  return trip?.loads.map((id) => paintOf(cargo.get(id) ?? '')) ?? [];
}

const kinds: Record<Line['kind'], string> = { train: 'Train', plane: 'Plane', boat: 'Boat' };
/** Such as "Train 1, on its way to Billwerder rail terminal". */
export function signText({ number, stop, trip }: Pick<Carrier, 'number' | 'stop' | 'trip'>, { kind, stops }: Pick<Line, 'kind' | 'stops'>, isMoving: boolean): string {
  const nameOf = (id: string | null) => stops.find((s) => s.id === id)?.name ?? 'an unknown place';
  const name = `${kinds[kind]} ${number}`;
  if (trip?.state === 'underway') return `${name}, ${isMoving ? 'on its way' : 'stands still on its way'} to ${nameOf(trip.to)}`;
  return `${name}, at ${nameOf(trip?.from ?? stop)}`;
}
