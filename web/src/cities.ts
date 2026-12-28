import { createContext, useCallback, useContext, useMemo } from 'react';
import type { City, Place } from './api';
import type { Names } from './names';

/** The cities of the world by id. */
export const Cities = createContext<ReadonlyMap<string, City>>(new Map());

/** The places of all cities by id. */
export const Places = createContext<ReadonlyMap<string, Place>>(new Map());

/** Where the own vehicles stand on the road, see Names. */
export const Nearby = createContext<Names['near']>(undefined);

export function useCityName(): (id: string) => string {
  const cities = useContext(Cities);
  return useCallback((id) => cities.get(id)?.name ?? 'an unknown place', [cities]);
}

/** Null for a trip from before cities had places. */
export function usePlaceName(): (id: string | null) => string | null {
  const places = useContext(Places);
  return useCallback((id) => places.get(id ?? '')?.name ?? null, [places]);
}

/** The city that a place belongs to, or null if the place is not known. */
export function useCityOfPlace(): (id: string | null) => string | null {
  const cities = useContext(Cities);
  const byPlace = useMemo(() => new Map([...cities.values()].flatMap((c) => c.places?.map((p) => [p.id, c.id] as const) ?? [])), [cities]);
  return useCallback((id) => byPlace.get(id ?? '') ?? null, [byPlace]);
}

export function useNames(): Names {
  const city = useCityName();
  const places = useContext(Places);
  const near = useContext(Nearby);
  return useMemo(() => ({ city, place: (id) => places.get(id ?? ''), near }), [city, places, near]);
}
