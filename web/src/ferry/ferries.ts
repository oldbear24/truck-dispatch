import type { LngLat } from '../map/style';

/** The part of a leg that goes over the sea. */
export interface LegSea { ferry: string; /** The port where it goes on board, as in the ferry. */ from: 0 | 1; /** The driving time at that port. The other port has one millisecond more. */ atMs: number }

// Ferries sail once a day by the clock of the game, whether somebody is on board or not. So the page needs no news about them.

export interface FerryPort { id: string; name: string; city: string; lon: number; lat: number }
/** All in minutes of the game: when it leaves after midnight, how long it is at sea, and how long before it leaves the port closes. */
export interface Sailing { leavesAt: number; takes: number; closes: number }
export interface Ferry {
  id: string;
  /** Both ports, such as "Travemünde – Helsinki". */
  name: string;
  ports: [FerryPort, FerryPort];
  /** From the first port, and from the second one. */
  sails: [Sailing, Sailing];
  /** From the first port to the second one. */
  way: LngLat[];
  meters: number;
}
/** One crossing of a trip. */
export interface FerryTrip {
  ferry: string;
  from: 0 | 1;
  leg: number;
  inPortAt: number;
  leavesAt: number;
  landsAt: number;
  /** Null for other companies, as the next two. */
  price: number | null;
  /** From its arrival until the port closes. */
  inHandMs: number | null;
  /** When the ferry has left that it was going to take, if it has missed one. */
  planned: number | null;
  /** Only in a quote: what happens if it comes too late for this one. */
  missed?: { leavesAt: number; arrivesAt: number; income: number; profit: number } | null;
}

/** Those of this world. They never change while somebody plays. */
let known: readonly Ferry[] = [];
export const knowFerries = (list: readonly Ferry[] | undefined): void => { known = list ?? []; };
export const ferries = (): readonly Ferry[] => known;
export const ferryOf = (id: string | undefined): Ferry | undefined => known.find((f) => f.id === id);

/** The home of the company, which is on one side of each ferry. */
let home: { country: string; lon: number; lat: number } | null = null;
export const knowHome = (city: typeof home | undefined): void => { home = city ?? null; };
/** Whether a crossing goes home. Where the home is not clearly on one side, it is not. */
export function goesHome({ ferry, from }: Pick<LegSea, 'ferry' | 'from'>, countryOf: (city: string) => string | undefined): boolean {
  const ports = ferryOf(ferry)?.ports;
  if (!ports || !home) return false;
  const [start, goal] = [ports[from], ports[from === 0 ? 1 : 0]];
  const [there, here] = [countryOf(goal.city) === home.country, countryOf(start.city) === home.country];
  if (there !== here) return there;
  const far = (p: FerryPort) => metresBetween([p.lon, p.lat], [home!.lon, home!.lat]);
  return far(goal) < 0.7 * far(start);
}

/** From where to where it goes, in the words of its name. A ferry that this page does not know has none. */
export function endsOf({ ferry, from }: Pick<LegSea, 'ferry' | 'from'>): { from: string; to: string } | null {
  const both = ferryOf(ferry)?.name.split(' – ');
  return both?.length === 2 ? { from: both[from]!, to: both[1 - from]! } : null;
}

const [minute, day] = [60_000, 86_400_000];
/** A ferry that is at sea now. */
export interface Ship {
  ferry: Ferry;
  from: 0 | 1;
  /** From 0 to 1. */
  share: number;
  /** On the clock of the game, in Unix milliseconds. */
  leavesAt: number;
  landsAt: number;
}
/** All ships at sea at a moment of the game. A crossing can take longer than a day, and then there are two on the same way. */
export function shipsAt(list: readonly Ferry[], gameTime: number): Ship[] {
  return list.flatMap((ferry) => ferry.sails.flatMap(({ leavesAt: minutes, takes }, from) => {
    const last = Math.floor((gameTime - minutes * minute) / day);
    return Array.from({ length: Math.floor(takes / 1440) + 1 }, (_, i): Ship => {
      const leavesAt = (last - i) * day + minutes * minute;
      return { ferry, from: from as 0 | 1, share: (gameTime - leavesAt) / (takes * minute), leavesAt, landsAt: leavesAt + takes * minute };
    }).filter((s) => s.share < 1);
  }));
}

/** Where a ship is, and where it is going, along its way. */
export function placeOfShip({ ferry, from, share }: Pick<Ship, 'ferry' | 'from' | 'share'>): LngLat {
  return pointAlong(ferry.way, from === 0 ? share : 1 - share);
}

/** The metres between two places, near enough for a way over the sea. */
export const metresBetween = ([lonA, latA]: readonly number[], [lonB, latB]: readonly number[]): number =>
  Math.hypot((lonB! - lonA!) * Math.cos((((latA! + latB!) / 2) * Math.PI) / 180), latB! - latA!) * 111_195;

const lengths = new WeakMap<readonly (readonly number[])[], number[]>();
/** A share of the metres of a way, and not of its points. */
export function pointAlong(points: readonly (readonly number[])[], share: number): LngLat {
  let sums = lengths.get(points);
  if (!sums) {
    sums = [0];
    for (let i = 1; i < points.length; i++) sums.push(sums[i - 1]! + metresBetween(points[i - 1]!, points[i]!));
    lengths.set(points, sums);
  }
  const goal = sums.at(-1)! * Math.max(0, Math.min(1, share));
  const i = Math.max(1, sums.findIndex((s) => s >= goal));
  const [a, b] = [points[i - 1]!, points[i] ?? points[i - 1]!];
  const t = (goal - sums[i - 1]!) / ((sums[i] ?? goal) - sums[i - 1]! || 1);
  return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t];
}
