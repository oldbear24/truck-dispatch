import type { TrailerKind, Truck } from '../api';
import { canFetchIn, pullFor } from '../fleet';
import { plural } from '../format';
import type { WagonKind } from '../garage';
import { listText } from '../names';
import type { Trailer } from '../api';
import { kindText } from '../trailers/words';
import type { Line, LineOrder, OwnWagons, WagonsOnTrip } from './api';

export const wagonName: Record<WagonKind, string> = { closed: 'Closed wagon', open: 'Open wagon', container: 'Container wagon', cooled: 'Cooled wagon', tank: 'Tank wagon', cars: 'Car wagon' };
/** In a sentence, such as "3 open wagons". A newer server can know more kinds than this page. */
export const someWagons = (count: number, kind: string): string => plural(count, (wagonName[kind as WagonKind] ?? 'Special wagon').toLowerCase());

/** What the dealer says about each kind. */
export const aboutWagon: Partial<Record<WagonKind, string>> = {
  closed: 'Walls that slide, and a roof. For everything that wants to arrive dry: paper, food, furniture and parcels.',
  open: 'A strong box without a lid. For steel, timber and machines, and for everything that one can shovel.',
  container: 'Only a frame with locks, because a container brings its own walls. For everything that comes from a ship or goes on one.',
  cooled: 'A fridge of fifteen metres. For frozen food, milk and fish, and nobody has to hurry because of the sun.',
};
/** The colour of something that often lies in it, for its picture. */
export const wagonSample: Partial<Record<WagonKind, string>> = { closed: '#b98146', open: '#dcc25a', container: '#b5342f', cooled: '#4aa3c7' };

export const ownOf = ({ here, away }: Pick<OwnWagons, 'here' | 'away'>): number => Object.values(here).reduce((sum, n) => sum + n, away);

/** Three trips in a real day are usual for a train that somebody looks after. */
const tripsADay = 3;
export function paysText({ paysAfter, saves }: Pick<OwnWagons, 'paysAfter' | 'saves'>, money: (cents: number) => string): string {
  const days = paysAfter / tripsADay;
  const time = days >= 14 ? `${Math.round(days / 7)} weeks` : plural(Math.round(days), 'day');
  return `It saves ${money(saves)} on each trip with a load on it. After ${plural(paysAfter, 'trip')}, it has paid for itself. With three trips a day, that is about ${time}.`;
}

/** The longest train of the company, in wagons. */
export const longestTrain = ({ carriers, models }: Pick<Line, 'carriers' | 'models'>): number => Math.max(0, ...carriers.map((c) => models.find((m) => m.id === c.model)?.maxLoads ?? 0));
/** More of a kind than fit on a train rarely go along. Undefined as long as that is not so. */
export function tooManyText(all: number, line: Pick<Line, 'carriers' | 'models'>): string | undefined {
  const most = longestTrain(line);
  return most > 0 && all > most ? `Your longest train takes ${plural(most, 'wagon')}. With ${all} of one kind, some mostly stand around at the other end, and save nothing there.` : undefined;
}

/** Which wagons a train takes along, and which of them belong to the company. */
export function wagonsText(wagons: readonly WagonsOnTrip[], money: (cents: number) => string): { takes: string; own: string } {
  const own = wagons.filter((w) => w.own > 0);
  const saves = wagons.reduce((sum, w) => sum + w.saves, 0);
  const isAll = wagons.every((w) => w.rented === 0);
  return {
    takes: `It takes ${listText(wagons.map((w) => someWagons(w.own + w.rented, w.kind)))}.`,
    own: own.length === 0 ? 'All of them are rented, and that is in the price.'
      : `${isAll ? 'All of them are yours' : `Yours are ${listText(own.map((w) => someWagons(w.own, w.kind)))}, and the others are rented`}. Your own ones save ${money(saves)}, and that is in the price already.`,
  };
}

/** What an own truck needs for an order, and whether the company can do that now. */
export interface TrailerNeed { needs: TrailerKind; /** An own truck can take it, maybe after it has fetched the trailer. */ can: boolean; text: string }
/**
 * Seen before somebody sends an own truck. Null if nobody has to think about it: for vans, with normal trailers, and with an older server.
 * @param trucks Own ones that could drive from the city.
 */
export function trailerNeed({ trailer: needs }: Pick<LineOrder, 'trailer'>, fleet: readonly Truck[], trailers: readonly Trailer[] | null, city: string | null, cityName: (id: string) => string): TrailerNeed | null {
  if (!needs || !trailers) return null;
  const what = `An own truck needs a ${kindText(needs)} for it`;
  const pulls = city === null ? [] : fleet.filter((t) => t.type === 'truck' && canFetchIn(t, city)).map((t) => ({ name: t.name, pull: pullFor(t, { trailer: needs }, trailers) }));
  const has = pulls.find((p) => p.pull.kind === 'has');
  if (has) return needs === 'curtain' ? null : { needs, can: true, text: `${what}, and ${has.name} has one.` };
  const takes = pulls.flatMap((p) => (p.pull.kind === 'takes' ? [p.pull.trailer] : []))[0];
  if (takes) return needs === 'curtain' ? null : { needs, can: true, text: `${what}, and one stands free in ${cityName(takes.cityId!)}.` };
  const own = trailers.filter((t) => t.kind === needs);
  const stands = [...new Set(own.flatMap((t) => (t.truckId === null && t.reservedBy === null && t.cityId ? [t.cityId] : [])))];
  if (stands.length) return { needs, can: true, text: `${what}, and has to fetch it first. ${stands.length > 1 ? 'Yours stand' : 'Yours stands'} in ${listText(stands.map(cityName))}.` };
  // All trucks are busy, but one of them has the right one behind it.
  if (needs === 'curtain' && pulls.length === 0) return null;
  return { needs, can: false, text: `${what}, and ${own.length ? 'yours is busy' : 'you have none'}. A hired one always brings the right one.` };
}
/** The special trailers that some orders need, in a few words. Undefined if normal ones are enough. */
export function needsText(orders: readonly Pick<LineOrder, 'trailer'>[]): string | undefined {
  const kinds = [...new Set(orders.flatMap((o) => (o.trailer && o.trailer !== 'curtain' ? [o.trailer] : [])))];
  return kinds.length ? `Own ones need ${listText(kinds.map((k) => `a ${kindText(k)}`))} for it.` : undefined;
}
