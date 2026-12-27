import { placeCount } from './plan';

/** A truck of the player, as the yard needs it. */
export interface YardTruck {
  id: number;
  number: number;
  /** It stands in the home city, so it is parked in the yard. */
  isHome: boolean;
}

/** Truck ids with the number of the place where they are parked. */
export type Places = ReadonlyMap<number, number>;

/**
 * Finds a place for every truck at home. A parked truck stays where it is. The others go to their own place, or to any
 * free one if a guest stands there. Trucks for which there is no room are left out.
 */
export function park(before: Places, trucks: readonly YardTruck[]): Places {
  const fleet = trucks.toSorted((a, b) => a.number - b.number);
  const places = new Map<number, number>();
  const taken = new Set<number>();
  const put = (id: number, place: number) => {
    places.set(id, place);
    taken.add(place);
  };
  for (const { id, isHome } of fleet) if (isHome && before.has(id)) put(id, before.get(id)!);
  fleet.forEach(({ id, isHome }, i) => {
    if (!isHome || places.has(id)) return;
    const free = Array.from({ length: placeCount }, (_, k) => (i + k) % placeCount).find((p) => !taken.has(p));
    if (free !== undefined) put(id, free);
  });
  return places;
}

export const samePlaces = (a: Places, b: Places) => a.size === b.size && [...a].every(([id, place]) => b.get(id) === place);

const list = new Intl.ListFormat('en-GB');

/** Says in words what the picture shows. */
export function homeText(trucks: readonly YardTruck[]): string {
  const home = trucks.filter((t) => t.isHome).map((t) => t.number).sort((a, b) => a - b);
  if (!home.length) return trucks.length ? 'Your yard is empty. All trucks are away.' : 'Your yard is empty.';
  return home.length === 1 ? `Truck ${home[0]} is in your yard.` : `Trucks ${list.format(home.map(String))} are in your yard.`;
}
