import type { Freight, Place, Trip } from './api';
import { type Drive, endsOf } from './legs';
import { shortPlaceName } from './places';

export interface Names {
  city: (id: string) => string;
  /** Undefined for a trip from before cities had places. */
  place: (id: string | null | undefined) => Place | undefined;
  /** The town near which a vehicle of the player stands for this reason. Only the messages of the drivers know it. */
  near?: (truckId: number, cause: string) => string | undefined;
}

/** A city or a place: its name, and the same at the end of a sentence like "arrives in Kiel". */
export interface Spot { name: string; at: string }

const inside = (name: string): Spot => ({ name, at: `in ${name}` });
function spotOf({ name, kind }: Place): Spot {
  if (kind === 'town') return inside(shortPlaceName(name));
  if (kind === 'special') return { name, at: `at ${name}` };
  return kind === 'customer' ? { name, at: `at ${name}'s` } : { name: shortPlaceName(name), at: `at ${name}` };
}

/** Outside of its city, so a sentence names the place and not the city. */
export const isOutside = (place: Place | undefined): boolean => place?.kind === 'town' || place?.kind === 'special';

/** Where a vehicle stands. A small town has its own name, although its loads are on the market of the city. */
export function standsAt(names: Names, city: string, placeId: string | null): Spot {
  const place = names.place(placeId);
  return place && isOutside(place) ? spotOf(place) : inside(names.city(city));
}

interface Between { from: string; to: string; fromPlace?: string | null; toPlace?: string | null }

/** "Kiel", "Kiel and Brno" */
export const listText = (words: readonly string[]) => words.join(', ').replace(/, ([^,]*)$/, ' and $1');

/** Whether a trip or a load stays in and around one city. */
export const isLocal = ({ from, to }: Pick<Between, 'from' | 'to'>) => from === to;

/** Where a trip or a load starts and ends. If it stays in one city, the name of the city says nothing, so these are the places. */
export function endsBetween(names: Names, { from, to, fromPlace, toPlace }: Between): { from: Spot; to: Spot } {
  const [start, goal] = [names.place(fromPlace), names.place(toPlace)];
  if (from !== to || !start || !goal) return { from: inside(names.city(from)), to: goal?.kind === 'special' ? spotOf(goal) : inside(names.city(to)) };
  return { from: spotOf(start), to: spotOf(goal) };
}

export const loadEnds = (names: Names, load: Pick<Freight, 'from' | 'to' | 'fromPlace' | 'toPlace'>) => endsBetween(names, load);

/** The same for a trip. The short drive to a load does not count. */
export function tripEnds(names: Names, { from, to, legs }: Pick<Trip, 'from' | 'to'> & { legs: Drive[] }) {
  const ends = endsOf(legs);
  return endsBetween(names, { from, to, fromPlace: ends.from, toPlace: ends.to });
}

/** "Prague to Kiel" for lists. Without places, a trip in one city has no better name. */
export function laneText(names: Names, lane: Between): string {
  if (isLocal(lane) && !(names.place(lane.fromPlace) && names.place(lane.toPlace))) return `In and around ${names.city(lane.from)}`;
  const { from, to } = endsBetween(names, lane);
  return `${from.name} to ${to.name}`;
}
