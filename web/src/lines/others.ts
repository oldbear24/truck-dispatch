import { clock, kilometres } from '../format';
import type { LngLat } from '../map/style';
import type { Line } from './api';
import { goesOnAt, partNow, phaseText } from './phase';
import { whyItStands } from './stayWords';
import { isThere, type Movement, spotOfOther } from './traffic';
import { metersAt, type Way } from './way';

// The trains, planes and boats of others, as somebody meets them on the map. The page only says what the traffic of the line says to everybody.

/** One of them, with its line. */
export interface Other { line: Line; movement: Movement }
/** As it stands in an address: the line, and its name there. */
export const otherIn = (line: Line['id'], id: string): string => `${line}.${id}`;
export function findOther(address: string | undefined, lines: readonly Line[], all: ReadonlyMap<Line['id'], readonly Movement[]>): Other | undefined {
  const dot = address?.indexOf('.') ?? -1;
  if (!address || dot < 0) return undefined;
  const line = lines.find((l) => l.id === address.slice(0, dot));
  const movement = line && all.get(line.id)?.find((m) => m.id === address.slice(dot + 1));
  return line && movement && { line, movement };
}

const names: Readonly<Record<string, string>> = { passenger: 'Passenger train', freight: 'Freight train', airliner: 'Passenger plane', barge: 'Barge', freighter: 'Freighter' };
const kinds = { train: 'Train', plane: 'Plane', boat: 'Boat', ship: 'Ship' } as const;
/** What it is: "Freight train", or "Train of Novák Trans" for a player. */
export const otherName = ({ kind, model, isPlayer, company }: Pick<Movement, 'kind' | 'model' | 'isPlayer' | 'company'>): string =>
  (isPlayer ? `${kinds[kind]} of ${company || 'another company'}` : names[model] ?? kinds[kind]);

/** How it is called on the radio: "Flight 1626", or "Barge 31". The numbers are those of its name on the line. */
export function callOf(movement: Pick<Movement, 'id' | 'kind' | 'model' | 'isPlayer' | 'company'>): string {
  const numbers = movement.id.match(/\d+/g) ?? [];
  const number = movement.kind === 'plane' ? numbers.slice(-2).map((n) => n.padStart(2, '0')).join('') : numbers.at(-1);
  return movement.isPlayer || !number ? otherName(movement) : `${movement.kind === 'plane' ? 'Flight' : otherName(movement)} ${number}`;
}
/** A plane of others is only there near one airport. Those of companies fly from one stop to the other. */
export const airportOf = ({ id }: Pick<Movement, 'id'>, { stops, alternate }: Pick<Line, 'stops' | 'alternate'>) => [...stops, alternate].find((s) => s && id.includes(s.id));
const comingDown = new Set(['descent', 'approach', 'landing', 'taxiIn', 'holding', 'landsFirst']);
/** From where to where. One of both is missing for a plane of others. */
export function otherWay(movement: Movement, line: Pick<Line, 'stops' | 'alternate'>): { start?: string; goal?: string } {
  const { kind, isPlayer, isBack, parts } = movement;
  if (kind === 'plane' && !isPlayer) {
    const name = airportOf(movement, line)?.name;
    return name === undefined ? {} : parts.some((p) => comingDown.has(p.phase ?? '')) ? { goal: name } : { start: name };
  }
  const [a, b] = line.stops;
  return isBack ? { start: b.name, goal: a.name } : { start: a.name, goal: b.name };
}
export const wayText = ({ start, goal }: { start?: string; goal?: string }): string => (start && goal ? `${start} to ${goal}` : start ? `From ${start}` : goal ? `To ${goal}` : '');

export interface OtherFacts { /** What it does now. */ does: string; kmh: number; high: string | null; isMoving: boolean; /** When it is there, if that is known. */ arrivesAt: number | null }
/** `quick` is how many times quicker than in real life the game goes, and `metersHigh` the height of a plane. */
export function otherFacts(movement: Movement, line: Line, now: number, quick: number, metersHigh: number | null): OtherFacts {
  const { kind, parts } = movement;
  const { start, goal } = otherWay(movement, line);
  const part = partNow(parts, now);
  const goes = Math.abs(metersAt(parts, now + 1000) - metersAt(parts, now));
  const isMoving = !!part && !part.stay && goes > 0.01;
  const until = part?.stay || part?.phase === 'anchor' ? goesOnAt(parts, now) : undefined;
  const words = part?.phase === 'unloading' ? `Stands at ${goal ?? start}` : part?.phase === 'climb' && !goal ? `Climbs away from ${start ?? 'its airport'}` : phaseText(kind, part, { start: start ?? goal ?? '', goal: goal ?? start ?? '', hasLoads: false }) ?? (part?.stay ? whyItStands(part.stay) : undefined);
  const arrivesAt = movement.arrivesAt ?? null;
  const moves = goal ? `${kind === 'plane' ? 'Flies' : kind === 'train' ? 'Drives' : 'Goes'} to ${goal}` : start ? `Has left ${start}` : 'Is on its way';
  return {
    does: words ? `${words}${until ? `, until ${clock(until)}` : ''}` : moves, kmh: isMoving ? Math.round((goes * 3.6) / Math.max(1, quick)) : 0, isMoving,
    high: kind === 'plane' && metersHigh !== null && metersHigh > 5 ? `${(Math.round(metersHigh / 50) * 50).toLocaleString('en-GB')} m high` : null,
    arrivesAt: arrivesAt !== null && arrivesAt > now && part?.phase !== 'unloading' ? arrivesAt : null,
  };
}
/** How far it still is, for a train or a boat. A plane of others comes from somewhere else. */
export const leftText = ({ kind, isPlayer, parts, isBack }: Movement, { meters }: Pick<Line, 'meters'>, now: number): string | null => {
  if (kind === 'plane' && !isPlayer) return null;
  const at = metersAt(parts, now);
  return kilometres(Math.max(0, isBack ? at : meters - at));
};

/** All that are on a line now: first those of players, then those that move. */
export const onLine = (movements: readonly Movement[] | undefined, now: number): Movement[] => {
  const rank = (m: Movement) => (m.isPlayer ? 0 : partNow(m.parts, now)?.stay ? 2 : 1);
  return (movements ?? []).filter((m) => isThere(m, now)).sort((a, b) => rank(a) - rank(b));
};
/** With whom one can go on after a ride: of the same kind, on its way, and for as long as possible. */
export function nextOther(all: readonly Other[], now: number, gone: Other | undefined): Other | undefined {
  const good = all.filter(({ line, movement: m }) => isThere(m, now) && m.id !== gone?.movement.id && (!gone || line.kind === gone.line.kind));
  const score = ({ line, movement: m }: Other) => (line.id === gone?.line.id ? 1e12 : 0) + (m.arrivesAt ?? m.parts.at(-1)!.endsAt) - now;
  return good.sort((a, b) => score(b) - score(a))[0];
}
/** The one on the map that is nearest to a click, in pixels. */
export function nearestTo<T extends { at: { x: number; y: number } }>(list: readonly T[], { x, y }: { x: number; y: number }, within = 16): T | undefined {
  let best: T | undefined; let far = within;
  for (const one of list) { const d = Math.hypot(one.at.x - x, one.at.y - y); if (d <= far) [best, far] = [one, d]; }
  return best;
}
export type PlaceOnMap = Other & { place: LngLat };
export const spotNow = ({ movement }: Other, way: Way, now: number) => spotOfOther(movement, way, now);
