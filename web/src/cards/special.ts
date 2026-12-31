import type { SpecialPlace } from '../api';

// Loads for the special places come as "special", and only the place says what it is. So whatever the server sends gets the words of the
// load right here, and no list, plan or report has to know about it.

const known = new Map<string, SpecialPlace>();
export function learnLoads(places: readonly SpecialPlace[]): void {
  for (const place of places) known.set(place.id, place);
}

export const isSpecial = (place: string | null | undefined): boolean => known.has(place ?? '');
/** The city beside it, or null for everything else. An empty trip can go to a city or to a special place. */
export const cityBeside = (goal: string): string | null => known.get(goal)?.city ?? null;

type Loaded = { cargo?: unknown; toPlace?: string | null; legs?: { toPlace?: string | null }[] };

/** Reads an answer of the server. */
export function readAnswer(text: string): unknown {
  if (!text.includes('"cargo":"special"')) return JSON.parse(text);
  return JSON.parse(text, (_, value: unknown) => {
    const load = value as Loaded | null;
    if (typeof load !== 'object' || load?.cargo !== 'special') return value;
    // Some reports name only the city.
    return { ...load, cargo: known.get(load.toPlace ?? load.legs?.at(-1)?.toPlace ?? '')?.load ?? 'special load' };
  });
}
