import type { Freight, Place } from './api';

const kinds = / (warehouse district|industrial area|wholesale market|rail terminal|(river|canal|container) port|town centre)$/;

/** "Altenwerder container port" becomes "Altenwerder", for a list where a symbol shows the kind. A seaport has the name of its city, so it stays. */
export const shortPlaceName = (name: string) => name.replace(kinds, '');

/** How many of the offers start at each place. */
export function loadsByPlace(offers: Freight[]): Map<string, number> {
  const loads = new Map<string, number>();
  for (const { fromPlace } of offers) loads.set(fromPlace, (loads.get(fromPlace) ?? 0) + 1);
  return loads;
}

/** Places where loads wait come first. Otherwise the order of the server stays. */
export const byLoads = (places: Place[], loads: ReadonlyMap<string, number>) =>
  places.toSorted((a, b) => (loads.get(b.id) ?? 0) - (loads.get(a.id) ?? 0));
