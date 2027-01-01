import type { PlaceKind, StopKind } from '../api';
import type { LandKind } from '../yard/models/works';
import { landSizes, plans, yard, type YardSize } from '../yard/plan';

// How much ground the places of the game take on the map in 3D. The page and the worker both know it, so there are no models here.

export type SpotKind = Exclude<PlaceKind, 'town' | 'special' | 'airport'> | StopKind;
/** Where own trains and boats are loaded. They lie along the rails or the water, and not beside a road. */
export type BerthKind = 'terminal' | 'quay';
/** The own land of a company beside one of them, or beside the taxiway of an airport. */
export type LandFoot = `${LandKind}-land-${YardSize}`;
export type FootKind = SpotKind | BerthKind | LandFoot | `yard-${YardSize}`;
export const isLand = (kind: string): kind is LandFoot => kind.includes('-land-');
export const isBerth = (kind: string): kind is BerthKind => kind === 'terminal' || kind === 'quay';

/** The street is in front, along Z, as in a yard. The gate is a number of metres along X. */
export interface Footprint {
  left: number;
  right: number;
  back: number;
  front: number;
  gate: number;
  /** How far it may go from its place on the map. */
  reach: number;
  /** It has to be somewhere. All others are left out where there is no free ground. */
  isNeeded?: boolean;
  /** What stands there where the ground is too small for it. */
  instead?: SpotKind;
  /** So much room it takes when it has grown. */
  grown?: { left: number; back: number };
}

const large = plans.large;
const yardOf = (size: YardSize): Footprint => ({
  left: plans[size].left, right: yard.right, back: plans[size].back, front: yard.front, gate: (yard.gate.from + yard.gate.to) / 2, reach: 650, isNeeded: true, grown: { left: large.left, back: large.back },
});
/** It grows to the right and to the back, so what stands on it stays where it is. */
const landOf = (size: YardSize): Footprint => ({ left: -landSizes.large.wide / 2, right: landSizes[size].wide - landSizes.large.wide / 2, back: -landSizes[size].deep, front: 0, gate: 0, reach: 620, isNeeded: true, grown: { left: -landSizes.large.wide / 2, back: -landSizes.large.deep } });
const loading = { left: -32, right: 32, back: -30, front: 20, gate: 0, reach: 420 };
const parking = { left: -30, right: 30, back: -13, front: 12, gate: -24, reach: 160 };

export const footprints: Record<FootKind, Footprint> = {
  // The front is the side of the rails or of the water.
  terminal: { left: -75, right: 75, back: -36, front: 0, gate: 0, reach: 420 },
  quay: { left: -60, right: 60, back: -36, front: 0, gate: 0, reach: 340 },
  port: loading, rail: loading, industrial: loading, warehouse: loading, market: loading,
  customer: { ...loading, left: -22, right: 22, back: -24 },
  services: { ...parking, left: -44, right: 44, back: -22, gate: -36, instead: 'fuel' }, rest_area: { ...parking, left: -34, right: 34, back: -18, gate: -28, instead: 'parking' }, parking, fuel: { ...parking, left: -20, right: 20, gate: -14 },
  'train-land-small': landOf('small'), 'train-land-medium': landOf('medium'), 'train-land-large': landOf('large'),
  'plane-land-small': landOf('small'), 'plane-land-medium': landOf('medium'), 'plane-land-large': landOf('large'),
  'boat-land-small': landOf('small'), 'boat-land-medium': landOf('medium'), 'boat-land-large': landOf('large'),
  'yard-small': yardOf('small'), 'yard-medium': yardOf('medium'), 'yard-large': yardOf('large'),
};
export const isSpot = (kind: PlaceKind | StopKind): kind is SpotKind => kind in footprints && !isBerth(kind) && !isLand(kind);
/** What a stop looks like. Only where vehicles can fill up, there are pumps. */
export const lookOf = ({ kind, fuel }: { kind: StopKind; fuel: boolean }): SpotKind => (fuel ? (kind === 'fuel' ? 'fuel' : 'services') : kind === 'services' ? 'rest_area' : kind);
