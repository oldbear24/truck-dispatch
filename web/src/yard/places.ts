import { type Bed, type Kind, kinds, plans, type YardPlan } from './plan';
import { nameOf, type Parked, words } from './vehicle';

/** Ids of vehicles and trailers with the number of the place where they are parked. */
export type Places = ReadonlyMap<number, number>;

/**
 * Finds a place for every vehicle at home. A parked one stays where it is. The others go to their own place, or to any
 * free one of their kind if a guest stands there. Vehicles for which there is no room are left out, see `waiting`.
 */
export function park(before: Places, vehicles: readonly Parked[], { parking }: YardPlan = plans.small): Places {
  const places = new Map<number, number>();
  const taken = new Set<number>();
  const put = (id: number, place: number) => {
    places.set(id, place);
    taken.add(place);
  };
  for (const kind of kinds) {
    const own = parking.flatMap((place, i) => (place.kind === kind ? i : []));
    const fleet = vehicles.filter((v) => (v.kind ?? 'truck') === kind).sort((a, b) => a.number - b.number);
    for (const { id, isHome } of fleet) if (isHome && own.includes(before.get(id)!)) put(id, before.get(id)!);
    fleet.forEach(({ id, isHome }, i) => {
      if (!isHome || places.has(id)) return;
      const free = own.map((_, k) => own[(i + k) % own.length]!).find((p) => !taken.has(p));
      if (free !== undefined) put(id, free);
    });
  }
  return places;
}

export const samePlaces = (a: Places, b: Places) => a.size === b.size && [...a].every(([id, place]) => b.get(id) === place);

/** How many vehicles of a kind are at home without a place in the yard. */
export const waiting = (vehicles: readonly Parked[], places: Places, kind: Kind) =>
  vehicles.filter((v) => v.isHome && (v.kind ?? 'truck') === kind && !places.has(v.id)).length;

/** The text on the sign for them, such as "+2 trucks". */
export const waitingText = (count: number, kind: Kind) => `+${count} ${kind}${count === 1 ? '' : 's'}`;

const list = new Intl.ListFormat('en-GB');

/** Says in words which vehicles the picture shows, with those outside for which there is no room. */
export function homeText(vehicles: readonly Parked[], places: Places): string {
  const ordered = vehicles.toSorted((a, b) => kinds.indexOf(a.kind ?? 'truck') - kinds.indexOf(b.kind ?? 'truck') || a.number - b.number);
  const parked = ordered.filter((v) => places.has(v.id));
  const more = kinds.flatMap((kind) => {
    const count = waiting(vehicles, places, kind);
    return count ? `${count} more ${kind}${count === 1 ? '' : 's'}` : [];
  });
  if (!parked.length) return vehicles.length ? 'Your yard is empty. All vehicles are away.' : 'Your yard is empty.';
  const home = `${named(parked)} ${parked.length === 1 ? 'is' : 'are'} in your yard.`;
  return more.length ? `${home} There is no room for ${list.format(more)}.` : home;
}

/** "Trucks 1 and 2" instead of "Truck 1 and Truck 2". */
function named(vehicles: readonly Parked[]): string {
  const groups = kinds.flatMap((kind) => {
    const numbers = vehicles.filter((v) => !v.name && (v.kind ?? 'truck') === kind).map((v) => String(v.number));
    if (numbers.length < 2) return vehicles.filter((v) => (v.kind ?? 'truck') === kind).map(nameOf);
    return [...vehicles.filter((v) => v.name && (v.kind ?? 'truck') === kind).map(nameOf), `${words[kind]}s ${list.format(numbers)}`];
  });
  return list.format(groups);
}

export const dogName = 'Colleague';

/** `away` is the vehicle with which he rides along. */
export const dogText = (name: string, bed: Bed, away: string | null = null) => (away !== null ? `${name}, the dog, is on tour with ${away}.` : bed === 'kennel' ? `${name}, the dog, sleeps in his kennel.` : `${name}, the dog, sleeps by the gate.`);
