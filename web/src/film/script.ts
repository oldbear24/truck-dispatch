// Turns the trips of a season into a film of about half a minute: what is shown
// when, and what is said about it. Nothing here draws anything.

import type { LngLat } from '../map/style';
import { type Names, isLocal, laneText } from '../names';
import { kindText } from '../trailers/words';
import type { Film, FilmTrip } from './api';

/** Milliseconds of the film. */
const titleTime = 2200;
const endTime = 1800;
const shortest = 6000;
const longest = 22_000;
const perTrip = 1100;
/** Nobody wants to watch parked trucks, so a time without any trip is over quickly. */
const longestPause = 450;
/** All pauses together get at most this part of the film. */
const pauseShare = 0.3;

const clamp = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));

/** A part of the film in which it runs at an even pace. */
interface Stretch { real: number; realEnd: number; film: number; filmEnd: number }

/** Money that arrives in a city. The place is only there after a trip in and around one city, where the city says too little. */
export interface Arrival { at: number; city: string; place?: LngLat; cents: number; trip: FilmTrip }

export interface Caption { at: number; text: string }

/** The best moment of the season. */
export interface Star { at: number; city: string; place?: LngLat; title: string; detail: string }

export interface Script {
  /** Of the whole film. */
  length: number;
  /** When the trucks start to move, and when the last one has arrived. */
  from: number;
  until: number;
  stretches: Stretch[];
  arrivals: Arrival[];
  captions: Caption[];
  star: Star | null;
}

/** The times in which at least one vehicle was on the road. The trips come in the order of their arrival. */
function busyTimes(trips: FilmTrip[]): [from: number, until: number][] {
  const busy: [number, number][] = [];
  for (const { departedAt, arrivedAt } of trips.toSorted((a, b) => a.departedAt - b.departedAt)) {
    const last = busy.at(-1);
    if (last && departedAt <= last[1]) last[1] = Math.max(last[1], arrivedAt);
    else busy.push([departedAt, arrivedAt]);
  }
  return busy;
}

function pace(trips: FilmTrip[]): Stretch[] {
  const busy = busyTimes(trips);
  const worked = busy.reduce((sum, [from, until]) => sum + until - from, 0) || 1;
  const length = clamp(shortest / 2 + trips.length * perTrip, shortest, longest);
  const most = Math.min(longestPause, (length * pauseShare) / Math.max(1, busy.length - 1));
  const pauses = busy.slice(1).map(([from], i) => Math.min(most, ((from - busy[i]![1]) / worked) * length));
  const speed = (length - pauses.reduce((a, b) => a + b, 0)) / worked;
  const stretches: Stretch[] = [];
  let film = titleTime;
  busy.forEach(([real, realEnd], i) => {
    if (i > 0) {
      const filmEnd = film + pauses[i - 1]!;
      stretches.push({ real: busy[i - 1]![1], realEnd: real, film, filmEnd });
      film = filmEnd;
    }
    const filmEnd = film + (realEnd - real) * speed;
    stretches.push({ real, realEnd, film, filmEnd });
    film = filmEnd;
  });
  return stretches;
}

/** Which moment of the season the film shows. */
export function realAt({ stretches }: Pick<Script, 'stretches'>, t: number): number {
  const s = stretches.find((s) => t < s.filmEnd) ?? stretches.at(-1)!;
  const share = clamp((t - s.film) / (s.filmEnd - s.film || 1), 0, 1);
  return s.real + (s.realEnd - s.real) * share;
}

/** When the film shows a moment of the season. What is before the first trip comes with it. */
export function filmAt({ stretches }: Pick<Script, 'stretches'>, real: number): number {
  const s = stretches.find((s) => real <= s.realEnd) ?? stretches.at(-1)!;
  const share = clamp((real - s.real) / (s.realEnd - s.real || 1), 0, 1);
  return s.film + (s.filmEnd - s.film) * share;
}

/** So long that everybody can read it. */
export const captionTime = 1700;

/** Drops what would come while another one is still there. The first ones in the list matter most. */
function apart(captions: Caption[]): Caption[] {
  const shown: Caption[] = [];
  for (const c of captions) if (shown.every((s) => Math.abs(s.at - c.at) >= captionTime)) shown.push(c);
  return shown.sort((a, b) => a.at - b.at);
}

/** Where a trip in and around one city has ended. */
function placeOf({ roads }: Film, trip: FilmTrip): LngLat | undefined {
  const end = isLocal(trip) ? roads[trip.legs.at(-1)?.routeId ?? '']?.at(-1) : undefined;
  return end && [end[0], end[1]];
}

function bestMoment(film: Film, at: (real: number) => number, homeCity: string, names: Names, money: (cents: number) => string): Star | null {
  const { shown, vehicles } = film;
  const vehicle = vehicles.at(-1);
  if (vehicle) return { at: at(vehicle.at), city: homeCity, title: `${vehicle.name} joined you`, detail: `Another ${vehicle.type} in your yard` };
  const best = shown.reduce<FilmTrip | null>((best, t) => (t.profit > (best?.profit ?? 0) ? t : best), null);
  if (!best) return null;
  return { at: at(best.arrivedAt), city: best.to, place: placeOf(film, best), title: laneText(names, best), detail: `Your best trip, ${money(best.profit)}${best.isFirstVisit ? ', and your first time there' : ''}` };
}

/** Writes the film. There is always at least one trip. */
export function scriptOf(film: Film, homeCity: string, names: Names, money: (cents: number) => string): Script {
  const stretches = pace(film.shown);
  const at = (real: number) => filmAt({ stretches }, real);
  const [from, until] = [titleTime, Math.ceil(stretches.at(-1)!.filmEnd)];
  const captions = apart([
    ...film.vehicles.map((v) => ({ at: at(v.at), text: `${v.name} joins you` })),
    ...(film.trailers ?? []).map((t) => ({ at: at(t.at), text: `Your new ${kindText(t.kind)} is here` })),
    ...film.shown.filter((t) => t.isFirstVisit).map((t) => ({ at: at(t.arrivedAt), text: `First time in ${names.city(t.to)}` })),
  ]);
  return {
    length: until + endTime, from, until, stretches, captions,
    arrivals: film.shown.map((trip) => ({ at: at(trip.arrivedAt), city: trip.to, place: placeOf(film, trip), cents: trip.profit, trip })),
    star: bestMoment(film, at, homeCity, names, money),
  };
}

const countTime = 400;

/** The money that the trips have brought so far. It counts up after each arrival, and ends at exactly the sum. */
export const earnedAt = ({ arrivals }: Pick<Script, 'arrivals'>, t: number) =>
  Math.round(arrivals.reduce((sum, a) => sum + a.cents * clamp((t - a.at) / countTime, 0, 1), 0));

/** An amount that rises from a city or a place. */
export type Pop = Omit<Arrival, 'trip'>;

export const popTime = 1200;

/** Amounts in the same city at almost the same time would cover each other, so they become one. */
export function popsOf(arrivals: Arrival[]): Pop[] {
  const pops: Pop[] = [];
  for (const { at, city, place, cents } of arrivals) {
    const last = pops.findLast((p) => p.city === city);
    if (last && at - last.at < popTime / 2) last.cents += cents;
    else pops.push({ at, city, place, cents });
  }
  return pops.filter((p) => p.cents !== 0);
}

export interface Totals { trips: number; meters: number; tonnes: number; cities: number; cents: number; loads: number; onTime: number }

/** The numbers at the end. */
export function totalsOf({ shown }: Pick<Film, 'shown'>): Totals {
  const sum = (of: (t: FilmTrip) => number) => shown.reduce((s, t) => s + of(t), 0);
  const loads = shown.filter((t) => t.cargo !== null);
  return {
    trips: shown.length, meters: sum((t) => t.meters), tonnes: sum((t) => t.tonnes ?? 0), cents: sum((t) => t.profit),
    cities: new Set(shown.flatMap((t) => [t.from, t.to])).size, loads: loads.length, onTime: loads.filter((t) => !t.late).length,
  };
}
