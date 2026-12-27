import type { Kind } from './plan';

/** How a vehicle looks. All colours are written as #rrggbb. */
export interface VehicleLook {
  paint: string;
  /** Colour of stripes, and of the roof of a van. */
  trim: string;
  /** Colour of the wheels. */
  rims: string;
  /** From 0 for clean and new to 1 for dirty and rusty. */
  wear: number;
  // The rest is only for trucks.
  cab: 'small' | 'large';
  headlights: 'round' | 'square';
  spoiler: boolean;
  skirts: boolean;
  /** Lamps on the roof, and more lights along the sides. */
  extraLights: boolean;
}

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
  /** What is missing here comes from `lookOf`. */
  look?: Partial<VehicleLook>;
}

/** What the yard needs to build a vehicle. */
export interface Model { kind: Kind; look: VehicleLook }
export type Models = ReadonlyMap<number, Model>;

const steel = '#c3c9cd';
const modern: VehicleLook = { paint: '#ffab1a', trim: '#fff3dc', rims: steel, wear: 0.05, cab: 'large', headlights: 'square', spoiler: false, skirts: false, extraLights: false };

/** Grandfather's old truck, with which every company starts. She is green, because the paint was cheap. */
export const bozena: VehicleLook = { ...modern, paint: '#5fa23f', trim: '#f3e6c3', rims: '#b8402f', wear: 0.5, cab: 'small', headlights: 'round' };

/** Grandfather's old van. */
export const flea: VehicleLook = { ...modern, paint: '#5f9fc4', trim: '#f5ead0', rims: '#f5ead0', wear: 0.35, headlights: 'round' };

/** Paints of later trucks. None is green, so that there is only one Božena. */
const paints = ['#ffab1a', '#2f6fb8', '#c9402f', '#e4e8eb', '#7a4f9e', '#1f8a8c'];

/** The look of a vehicle that says nothing or only a part of it. The first truck of a company is the inherited one. */
export function lookOf({ kind = 'truck', number, look }: Pick<YardVehicle, 'kind' | 'number' | 'look'>): VehicleLook {
  if (kind === 'van') return { ...flea, ...look };
  if (number === 1 && !look?.paint) return { ...bozena, ...look };
  const paint = look?.paint ?? paints[(number + paints.length - 2) % paints.length]!;
  return { ...modern, trim: trimFor(paint), ...look, paint };
}

/** A light tone of a paint, or a dark blue one when the paint itself is light. */
function trimFor(paint: string): string {
  const parts = [1, 3, 5].map((i) => parseInt(paint.slice(i, i + 2), 16));
  const [r, g, b] = parts as [number, number, number];
  if (r * 0.3 + g * 0.59 + b * 0.11 > 205) return '#2f4256';
  return `#${parts.map((v) => Math.round(v + (255 - v) * 0.8).toString(16).padStart(2, '0')).join('')}`;
}

/** Such as "Božena" or "Truck 3". */
export const nameOf = ({ kind = 'truck', number, name }: Pick<YardVehicle, 'kind' | 'number' | 'name'>) => name ?? `${kind === 'van' ? 'Van' : 'Truck'} ${number}`;

export const modelsOf = (vehicles: readonly YardVehicle[]): Models => new Map(vehicles.map((v) => [v.id, { kind: v.kind ?? 'truck', look: lookOf(v) }]));
