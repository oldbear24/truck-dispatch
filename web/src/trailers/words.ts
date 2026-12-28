import type { Trailer, TrailerKind, Truck, TripTrailer } from '../api';
import { type Names, listText } from '../names';
import type { Kept } from './trailers';

export const trailerName: Record<TrailerKind, string> = { curtain: 'Normal trailer', reefer: 'Cooling trailer', tipper: 'Tipper', container: 'Container trailer' };
/** In a sentence, such as "a tipper". A server that is newer than the page may know more kinds. */
export const kindText = (kind: TrailerKind) => (trailerName[kind] ?? 'Special trailer').toLowerCase();
/** "Tipper 3" */
export const titleOf = ({ kind, number }: Pick<Trailer, 'kind' | 'number'>) => `${trailerName[kind] ?? 'Trailer'} ${number}`;
/** The same in a sentence: "tipper 3" */
export const calledIn = (t: Pick<Trailer, 'kind' | 'number'>) => titleOf(t).toLowerCase();

/** What the dealer says about each kind. */
export const aboutTrailer: Record<TrailerKind, string> = {
  curtain: 'Curtains on both sides, so a forklift gets to everything. Most loads go on this one, and every truck already has one.',
  reefer: 'A fridge on wheels, for everything that must not get warm. The cooling unit hums all night, and the driver gets used to it.',
  tipper: 'A big open box that empties itself in a minute. For everything that one can shovel. Nothing for people with a white shirt.',
  container: 'Only a frame with locks, because a container brings its own walls. For everything that comes from a ship or goes on one.',
};

const nameOf = (id: number | null, fleet: readonly Pick<Truck, 'id' | 'name'>[]) => fleet.find((t) => t.id === id)?.name ?? 'another truck';

/** Where a trailer is, and who takes it next. */
export function whereText({ cityId, truckId, reservedBy }: Trailer, fleet: readonly Truck[], city: Names['city']): string {
  if (truckId !== null) {
    const truck = fleet.find((t) => t.id === truckId);
    return `Behind ${nameOf(truckId, fleet)}${truck?.cityId ? `, in ${city(truck.cityId)}` : truck ? ', on the road' : ''}`;
  }
  return `Stands in ${city(cityId ?? '')}${reservedBy !== null ? `, and ${nameOf(reservedBy, fleet)} takes it next` : ''}`;
}

/** Why it stays for now, and what the player can do about it. */
export function keptText(why: Kept, t: Trailer, fleet: readonly Truck[], homeCity: string): string {
  const verb = t.lease ? 'give it back' : 'sell it';
  // Another normal one would do as well, see standInFor.
  const or = t.kind === 'curtain' ? ` Or at once, when another normal trailer stands free in ${homeCity}.` : '';
  switch (why) {
    case 'inherited': return 'It is as old as Božena and stays in the family. Nobody can sell it.';
    case 'comesWith': return `It came with ${nameOf(t.comesWith, fleet)}, so it also goes back with ${nameOf(t.comesWith, fleet)}.`;
    case 'behind': return `You can ${verb} when it stands alone in ${homeCity}. ${nameOf(t.truckId, fleet)} leaves it there when it takes another trailer.${or}`;
    case 'reserved': return `${nameOf(t.reservedBy, fleet)} takes it with its next load. You can ${verb} later, when it is free in ${homeCity}.${or}`;
    case 'away': return `You can ${verb} only in ${homeCity}. Take it there on an empty trip, or with a load that needs it.${or}`;
  }
}

/** What a truck without the right trailer needs, in a few words. */
export function lacksText({ needs, stands, hasAny, begins }: { needs: TrailerKind; stands: string[]; hasAny: boolean; begins?: string }, city: Names['city']): string {
  // The trailer is changed where the truck begins, and not where the load is.
  const what = `Needs a ${kindText(needs)}${begins ? ` in ${city(begins)}` : ''}`;
  if (stands.length > 0) return `${what}. ${stands.length > 1 ? 'Yours stand' : 'Yours stands'} in ${listText(stands.map(city))}`;
  return hasAny ? `${what}, and yours is busy` : `${what}, and you have none`;
}

/** What the driver does before the trip, or null when the trailer stays. The company may not have the old one any more. */
export function swapText(trailer: TripTrailer | null | undefined, trailers: readonly Trailer[] | null, city: string | null): string | null {
  if (!trailer?.takes) return null;
  const left = trailers?.find((t) => t.id === trailer.leaves);
  const stays = left ? `${titleOf(left)} stays${city ? ` in ${city}` : ' there'} until a truck takes it again.` : trailer.leaves === null ? 'The truck has none now.' : '';
  return `First the driver takes ${calledIn(trailer)}. ${stays}`.trim();
}

/** "3 t too heavy" */
export const heavyText = (tonnes: number) => `${tonnes} t too heavy`;

/** A chance for people who do not think in percent. */
export const oddsText = (percent: number) => (percent > 50 ? 'more likely than not' : `about 1 of ${Math.round(100 / percent)} such trips`);
