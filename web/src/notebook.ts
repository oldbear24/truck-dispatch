import type { CityNotes, Trip } from './api';
import { perKm, plural } from './format';
import { trailerName } from './trailers/words';

/** What the player's trucks and vans have seen, by city. */
export type Notes = ReadonlyMap<string, CityNotes>;

/**
 * Whether a trip has brought one of the player's vehicles to a city for the first time.
 * The notes can be from before the arrival or from after it.
 */
export function isFirstVisit(notes: Notes, { from, to, arrivesAt }: Pick<Trip, 'from' | 'to' | 'arrivesAt'>): boolean {
  if (from === to) return false; // the vehicle never left the city
  const known = notes.get(to);
  return !known || (known.visits === 1 && known.lastVisitAt === arrivesAt);
}

/** "mostly 1 or 2 loads". One or two visits are too few to say "mostly". */
export function loadsSeen({ visits, loadsFrom, loadsTo }: CityNotes): string {
  const isSame = loadsFrom === loadsTo;
  const loads = !isSame ? `${loadsFrom} ${loadsTo - loadsFrom === 1 ? 'or' : 'to'} ${loadsTo} loads` : loadsTo === 0 ? 'no loads' : plural(loadsTo, 'load');
  if (visits > 2) return `mostly ${loads}`;
  return visits === 2 && isSame ? `${loads} each time` : loads;
}

/** A few words for long lists. */
export function shortNote(n: CityNotes | undefined): string {
  if (!n) return 'Never visited';
  return `${plural(n.visits, 'visit')}, ${n.averagePay === null ? 'no loads seen' : `about ${perKm(n.averagePay)}`}`;
}

export const longNote = (n: CityNotes) =>
  [plural(n.visits, 'visit'), loadsSeen(n), n.averagePay !== null && `about ${perKm(n.averagePay)}`].filter(Boolean).join(', ');

/** "Tipper: on 2 of 5 visits". Empty with normal loads only, and on a server from before trailers. */
export const trailerNotes = ({ visits, trailers = [] }: CityNotes) =>
  trailers.filter((t) => t.visits > 0).map((t) => ({ kind: t.kind, name: trailerName[t.kind], text: t.visits === visits ? (visits === 1 ? 'on your visit' : 'on every visit') : `on ${t.visits} of ${plural(visits, 'visit')}` }));

export type NoteSorting = 'lastVisit' | 'averagePay' | 'name';

/** The latest or best first. Cities where no load was seen have no pay, so they come last. */
export function sortNotes(notes: Iterable<CityNotes>, by: NoteSorting, cityName: (id: string) => string): CityNotes[] {
  const compare: Record<NoteSorting, (a: CityNotes, b: CityNotes) => number> = {
    lastVisit: (a, b) => b.lastVisitAt - a.lastVisitAt,
    averagePay: (a, b) => (b.averagePay ?? -1) - (a.averagePay ?? -1),
    name: () => 0,
  };
  return [...notes].sort((a, b) => compare[by](a, b) || cityName(a.city).localeCompare(cityName(b.city)));
}
