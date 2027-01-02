import type { City } from '../api';
import { isNotOpen } from '../cities';
import { metresBetween } from '../ferry/ferries';
import type { LngLat } from './style';

const at = ({ lon, lat }: City): LngLat => [lon, lat];
/** All cities where one can drive. Those of a land that is still closed would only make the map smaller. */
export const placesOfOpen = (cities: readonly City[]): LngLat[] => { const open = cities.filter((c) => !isNotOpen(c)); return (open.length ? open : cities).map(at); };

/** So far around the home one sees at first, in metres, and at least so many cities. */
const [near, least] = [320_000, 6];
/** Where the map begins: the cities with something of the own company, and those around its home. The whole map is much larger than any trip. */
export function placesAround(cities: readonly City[], own: readonly string[]): LngLat[] | undefined {
  const home = cities.find((c) => c.id === own[0]);
  if (!home) return undefined;
  const open = cities.filter((c) => !isNotOpen(c)).toSorted((a, b) => metresBetween(at(a), at(home)) - metresBetween(at(b), at(home)));
  return [...new Set([...open.filter((c, i) => i < least || metresBetween(at(c), at(home)) < near), ...open.filter((c) => own.includes(c.id))])].map(at);
}
