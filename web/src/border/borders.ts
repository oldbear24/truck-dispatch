import { createContext, useCallback, useContext } from 'react';
import { type Border, getBorders } from '../api';
import { notOpenText } from '../cities';
import { useLoaded } from '../hooks/useLoaded';
import { listText } from '../names';

/** The borders of this world. A new world has none, and an older server does not know them. */
export const Borders = createContext<readonly Border[]>([]);
export const useBorders = (): readonly Border[] => useContext(Borders);

const nobody: readonly Border[] = [];
/** Loads them once a minute, because the help of others counts, too. */
export function useKnownBorders() {
  const { data, reload } = useLoaded(getBorders);
  return { borders: data ?? nobody, reload };
}

export const isClosed = ({ state }: Pick<Border, 'state'>): boolean => state !== 'open';
/** The closed border in front of a city. */
export const borderOf = (borders: readonly Border[], city: string): Border | undefined => borders.find((b) => isClosed(b) && b.cities.includes(city));

/** What one calls it: a road has a barrier, and a ferry has a ramp. */
export const wordsFor = ({ name, isSea }: Pick<Border, 'name' | 'isSea'>) => (isSea
  ? { title: `The ferry to ${name}`, closed: `The quay of the ferry to ${name}, which does not sail yet`, sign: `The sign at the quay of the ferry to ${name}`, shut: 'The ramp is still up.' }
  : { title: `The border to ${name}`, closed: `The closed border to ${name}`, sign: `The sign at the border to ${name}`, shut: 'The barrier is still down.' });

/** Why nobody can drive to some cities, in one sentence. */
export function useClosedText(): (cities: readonly { id: string; name: string }[]) => string {
  const borders = useBorders();
  return useCallback((cities) => {
    const names = cities.map((c) => c.name);
    const closed = cities.map((c) => borderOf(borders, c.id));
    if (!closed.every((b) => b)) return notOpenText(names);
    return `${listText(names)} ${names.length === 1 ? 'is' : 'are'} not open yet, because the ${closed.every((b) => b!.isSea) ? 'ferry does not sail yet' : 'border is still closed'}.`;
  }, [borders]);
}

/** Places on the line: one for the card, where usually no cities and vehicles are, and more of them for a closer look. */
export function postsOf(line: Border['line']): { main: [number, number]; others: [number, number][] } | null {
  if (line.length < 2) return null;
  const far = [0];
  for (let i = 1; i < line.length; i++) far.push(far[i - 1]! + Math.hypot((line[i]![0] - line[i - 1]![0]) * 0.63, line[i]![1] - line[i - 1]![1]));
  const at = (share: number): [number, number] => {
    const goal = far.at(-1)! * share;
    const i = Math.max(1, far.findIndex((f) => f >= goal));
    const t = (goal - far[i - 1]!) / (far[i]! - far[i - 1]! || 1);
    return [line[i - 1]![0] + (line[i]![0] - line[i - 1]![0]) * t, line[i - 1]![1] + (line[i]![1] - line[i - 1]![1]) * t];
  };
  return { main: at(0.27), others: [at(0.06), at(0.62), at(0.88)] };
}
