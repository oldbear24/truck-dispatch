import { type Site, type Yard, type YardOnMap, getFreeSites, getYardMap } from '../api';
import { useLoaded } from '../hooks/useLoaded';

const none: YardOnMap[] = [];

/**
 * The yards of everybody.
 * @param version From the live connection. Another number means that something has changed. Null with a server that has no yards.
 */
export const useYardMap = (version: number | null): YardOnMap[] =>
  useLoaded(async () => (version === null ? none : await getYardMap()), version, true).data ?? none;

/** Where nobody has a yard yet, those near a motorway first. Null for no city. */
export function useFreeSites(city: string | null, version: number | null) {
  // While the answer for another city is on its way, the old one does not count.
  const { data, error, reload } = useLoaded(async () => (city === null ? null : { city, sites: sorted(await getFreeSites(city)) }), `${city} ${version}`);
  return { sites: data && data.city === city ? data.sites : null, error, reload };
}

export const sorted = (sites: readonly Site[]) => sites.toSorted((a, b) => a.motorwayMinutes - b.motorwayMinutes || a.name.localeCompare(b.name));

/** Such as "4 min". */
export const minutesOf = ({ motorwayMinutes }: Pick<Site, 'motorwayMinutes'>) => `${Math.max(1, motorwayMinutes)} min`;
export const wayOf = (site: Pick<Site, 'motorwayMinutes'>) => `${minutesOf(site)} to the motorway`;

/** What the player wants with the land of a city: a first yard there, or another place for the one that is there. */
export interface Wish { city: string; yard: Yard | null }

/** What stands between a player and a place. */
export type Obstacle = 'has' | 'full' | 'taken' | null;

/** Null when nothing does. A yard that was bought or moved a moment ago is no longer free, but nobody else has it. */
export function obstacleOf({ city, yard }: Wish, free: readonly Site[], chosen: string | undefined, yards: readonly Yard[]): Obstacle {
  if (chosen !== undefined && yards.some((y) => y.site?.id === chosen) || !yard && yards.some((y) => y.city === city)) return 'has';
  if (!free.length) return 'full';
  return chosen !== undefined && !free.some((s) => s.id === chosen) ? 'taken' : null;
}
