import { createContext, useContext } from 'react';
import type { Freight, Trailer, TrailerKind, Truck } from '../api';
import type { CargoId } from '../garage/catalogue/vehicles';

// The trailers of the company. Everything here also works with a server from before them: then there is no list.

/** All trailers of the company. Null on a server that knows none. */
export const Trailers = createContext<readonly Trailer[] | null>(null);
export const useTrailers = () => useContext(Trailers);

/** The normal one first, as the dealer has them. */
export const trailerKinds = ['curtain', 'reefer', 'tipper', 'container'] as const satisfies readonly TrailerKind[];

/** Whoever has only normal trailers does not have to think about them, so most of the page keeps quiet then. */
export const hasSpecial = (trailers: readonly Trailer[] | null) => trailers?.some((t) => t.kind !== 'curtain') ?? false;

/** Those that a truck in a city can take now. The one with the lowest number comes first, because the server takes that one. */
export const freeIn = (trailers: readonly Trailer[], kind: TrailerKind, city: string | null) =>
  trailers.filter((t) => t.kind === kind && t.cityId !== null && t.cityId === city && t.truckId === null && t.reservedBy === null).sort((a, b) => a.number - b.number);

/** The kinds that a truck can take along from where it stands, without the one that it has. */
export const kindsToTake = (trailers: readonly Trailer[] | null, { cityId, trailer, type }: Pick<Truck, 'cityId' | 'trailer' | 'type'>): TrailerKind[] =>
  (trailers && type === 'truck' && cityId ? trailerKinds.filter((kind) => kind !== trailer && freeIn(trailers, kind, cityId).length > 0) : []);

/** A load for a kind of trailer that the company does not have. It is not wrong, only for somebody else. */
export const isForOthers = ({ trailer }: Pick<Freight, 'trailer'>, trailers: readonly Trailer[] | null) =>
  !!trailer && trailer !== 'curtain' && trailers !== null && !trailers.some((t) => t.kind === trailer);

/** Why a trailer cannot go back to the dealer now. */
export type Kept = 'inherited' | 'comesWith' | 'behind' | 'reserved' | 'away';
export function whyKept({ isInherited, comesWith, truckId, reservedBy, cityId }: Trailer, homeCity: string): Kept | null {
  if (isInherited) return 'inherited';
  if (comesWith !== null) return 'comesWith';
  if (truckId !== null) return 'behind';
  if (reservedBy !== null) return 'reserved';
  return cityId === homeCity ? null : 'away';
}

const seen: Record<string, CargoId> = { coal: 'coal', sand: 'sand', salt: 'salt', grain: 'grain', heating_material: 'coal', containers: 'container', sea_goods: 'container' };
/** What one sees of a cargo on a trailer that is open. A closed one looks the same with everything in it. */
export const cargoOn = (cargo: string | null): CargoId | undefined => (cargo === null ? undefined : seen[cargo]);
