import { duration } from '../format';
import type { LngLat } from '../map/style';
import type { RiverDay, RiverLock, RiverMap, Stretch } from './riverApi';
import { cornerAt, placeAt, type Way } from './way';

// The river in three colours for one boat. How much water the boat needs and how deep the river is both come from the server, so the map says the same as the plan.

/** `deep`: always enough. `just`: enough if the weather is as people expect it. */
export type Depth = 'deep' | 'just' | 'shallow';
export const depthOf = ({ depthCm, leastCm }: Pick<Stretch, 'depthCm' | 'leastCm'>, needsCm: number): Depth => (needsCm <= leastCm ? 'deep' : needsCm <= depthCm ? 'just' : 'shallow');
export const depthName: Record<Depth, string> = { deep: 'Deep enough', just: 'Just enough', shallow: 'Too shallow' };

/** The line between two metres, with the corners in between. */
export function pieceOf(way: Way, from: number, to: number): LngLat[] {
  const [a, b] = [cornerAt(way, from)[0], cornerAt(way, to)[0]];
  return [placeAt(way, from), ...way.points.slice(a + 1, b + 1), placeAt(way, to)];
}
/** What the map draws, each colour with its pieces. */
export function coloursOf(way: Way, { stretches }: Pick<RiverDay, 'stretches'>, needsCm: number): Record<Depth, LngLat[][]> {
  const all: Record<Depth, LngLat[][]> = { deep: [], just: [], shallow: [] };
  for (const s of stretches) all[depthOf(s, needsCm)].push(pieceOf(way, s.from, s.to));
  return all;
}

/** The one stretch that decides. All others are deeper. */
const atShallow = ({ stretches }: Pick<RiverDay, 'stretches'>, meters: number): Stretch | undefined => stretches.find((s) => s.from <= meters && meters < s.to) ?? stretches.at(-1);
export function dayDepth(day: RiverDay, { shallow }: Pick<RiverMap, 'shallow'>, needsCm: number): Depth {
  const decides = atShallow(day, shallow.meters);
  return day.isFlood ? 'shallow' : decides ? depthOf(decides, needsCm) : 'deep';
}
/** The same in one or two sentences. Further ahead, nobody knows the rain yet. */
export function riverText(day: RiverDay, river: Pick<RiverMap, 'shallow' | 'locks'>, needsCm: number): string {
  const { name } = river.shallow;
  if (day.isFlood) return 'There is a flood. All boats stay where they are on this day.';
  const depth = dayDepth(day, river, needsCm);
  const lock = day.isLockNeeded && river.locks.find((l) => !l.isAlways);
  const more = lock ? ` The river is so low that boats go through the lock in ${lock.name}.` : '';
  if (depth === 'deep') return `The water is deep enough for it, also near ${name}.${more}`;
  if (depth === 'just') return `It should just get past ${name}. If there is less water than people expect, it lies too deep there.${more}`;
  return `${day.sure === 'later' ? `It will probably lie too deep near ${name}. More rain can still change that.` : `It lies too deep near ${name}.`} Take fewer loads, or wait for more water.${more}`;
}
export const lockText = ({ takesMs, waitMs }: Pick<RiverLock, 'takesMs' | 'waitMs'>): string => `${duration(takesMs)} in the lock${waitMs >= 30_000 ? `, and usually ${duration(waitMs)} of waiting before it` : ''}`;
