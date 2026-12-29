import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Yard } from '../api';
import { read, write } from '../storage';
import { type YardSize, yardSizes } from '../yard/plan';
import type { BuildingKind, BuildingLevel } from '../yard/plots';

/** Something that was finished since the player looked the last time. */
export type YardNews = { yard: number; city: string } & ({ what: 'building'; plot: number; kind: BuildingKind; level: BuildingLevel } | { what: 'land'; size: YardSize });

/** What the player has seen of each yard: its size, and the level on every plot. */
export type Seen = Record<number, { size: YardSize; levels: number[] }>;

const key = 'truck-dispatch-yard-seen';
const recordOf = ({ size, plots }: Yard): Seen[number] => ({ size, levels: plots.map((p) => p.level) });

/** A yard that is seen for the first time has no news. */
export function newsOf(yards: readonly Yard[], seen: Seen): YardNews[] {
  return yards.flatMap(({ id: yard, city, size, plots }): YardNews[] => {
    const before = seen[yard];
    if (!before) return [];
    const land: YardNews[] = yardSizes.indexOf(size) > yardSizes.indexOf(before.size) ? [{ yard, city, what: 'land', size }] : [];
    return [...land, ...plots.flatMap(({ plot, kind, level }): YardNews[] => (kind && level && level > (before.levels[plot - 1] ?? 0) ? [{ yard, city, what: 'building', plot, kind, level }] : []))];
  });
}

/** What a player sees now. News stay until they are seen, but what is gone is forgotten at once, so that building it again is news again. */
export function remember(yards: readonly Yard[], seen: Seen, looked: readonly number[]): Seen {
  return Object.fromEntries(yards.map((yard) => {
    const [before, now] = [seen[yard.id], recordOf(yard)];
    if (!before || looked.includes(yard.id)) return [yard.id, now];
    return [yard.id, { size: before.size, levels: now.levels.map((level, i) => Math.min(level, before.levels[i] ?? 0)) }];
  }));
}

const start = (): Seen => {
  try {
    return (JSON.parse(read(key) ?? '{}') as Seen | null) ?? {};
  } catch {
    return {}; // somebody has changed it
  }
};

/** The news of all yards, and the way to say that the player has seen those of one. */
export function useYardNews(yards: readonly Yard[] | null): { news: YardNews[]; look: (yard: number) => void } {
  const [seen, setSeen] = useState(start);
  const keep = useCallback((next: Seen) => {
    setSeen(next);
    write(key, JSON.stringify(next));
  }, []);
  const next = yards && remember(yards, seen, []);
  const isNew = next !== null && Object.entries(next).some(([id, now]) => JSON.stringify(now) !== JSON.stringify(seen[Number(id)]));
  useEffect(() => { if (isNew) keep(next!); }, [isNew]);
  const news = useMemo(() => (yards ? newsOf(yards, seen) : []), [yards, seen]);
  return { news, look: (yard) => { if (yards) keep(remember(yards, seen, [yard])); } };
}
