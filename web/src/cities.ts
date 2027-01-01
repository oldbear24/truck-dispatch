import { createContext, useCallback, useContext, useMemo } from 'react';
import type { City, Place, World } from './api';
import { listText, type Names } from './names';

/** The cities of the world by id. */
export const Cities = createContext<ReadonlyMap<string, City>>(new Map());

/** A city for which the game has no roads yet. An older server does not say it, and then all are open. */
export const isNotOpen = (city: Pick<City, 'isOpen'> | undefined): boolean => city?.isOpen === false;
export const notOpenText = (names: readonly string[]): string =>
  `${listText(names)} ${names.length === 1 ? 'is' : 'are'} not open yet, because the game still waits for ${names.length === 1 ? 'its' : 'their'} part of the map.`;

/**
 * The world with a newer list of cities. What has not changed stays the same object, because the map is made again for every new one:
 * it would go back to its first view, and build all of its land again.
 */
export function withCities(old: World, now: Pick<World, 'cities' | 'specialPlaces'>): World {
  const same = (key: 'cities' | 'specialPlaces') => JSON.stringify(old[key]) === JSON.stringify(now[key]);
  const [hasSameCities, hasSamePlaces] = [same('cities'), same('specialPlaces')];
  if (hasSameCities && hasSamePlaces) return old;
  return { ...old, ...(!hasSameCities && { cities: now.cities }), ...(!hasSamePlaces && { specialPlaces: now.specialPlaces }) };
}

/** The places of all cities by id. */
export const Places = createContext<ReadonlyMap<string, Place>>(new Map());

/** Where the own vehicles stand on the road, see Names. */
export const Nearby = createContext<Names['near']>(undefined);

/** Also for a special place, because an empty trip can go there as to a city. */
export function useCityName(): (id: string) => string {
  const [cities, places] = [useContext(Cities), useContext(Places)];
  return useCallback((id) => cities.get(id)?.name ?? (places.get(id)?.kind === 'special' ? places.get(id)!.name : 'an unknown place'), [cities, places]);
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
