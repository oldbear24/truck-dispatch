import { useCallback, useEffect, useMemo, useState } from 'react';
import { read, write } from '../storage';
import { type YardSize, yardSizes } from '../yard/plan';
import { type BuildingKind, type BuildingLevel, buildingNames } from '../yard/plots';

/** Something that was finished since the player looked the last time. */
export type YardNews = { yard: YardKey; city: string; /** Beside a terminal, an airport or a port: its name. */ place?: string } & ({ what: 'building'; plot: number | string; /** Of the building. */ name: string; level: BuildingLevel } | { what: 'land'; size: YardSize });
/** The number of a yard, or 'land-3' for land of trains, planes and boats. */
export type YardKey = number | string;
/** What can have news: a yard, or such a land. */
export interface Grown { id: YardKey; city: string; size: YardSize; place?: string; plots: readonly { plot: number | string; kind: string | null; level: 0 | BuildingLevel }[]; nameOf?: (kind: string) => string }

/** What the player has seen of each yard: its size, and the level on every plot. */
export type Seen = Record<YardKey, { size: YardSize; levels: number[] }>;

const key = 'truck-dispatch-yard-seen';
const recordOf = ({ size, plots }: Grown): Seen[YardKey] => ({ size, levels: plots.map((p) => p.level) });

/** A yard that is seen for the first time has no news. */
export function newsOf(yards: readonly Grown[], seen: Seen): YardNews[] {
  return yards.flatMap(({ id: yard, city, size, place, plots, nameOf = (kind) => buildingNames[kind as BuildingKind] }): YardNews[] => {
    const before = seen[yard];
    if (!before) return [];
    const at = { yard, city, ...(place && { place }) };
    const land: YardNews[] = yardSizes.indexOf(size) > yardSizes.indexOf(before.size) ? [{ ...at, what: 'land', size }] : [];
    return [...land, ...plots.flatMap(({ plot, kind, level }, i): YardNews[] => (kind && level && level > (before.levels[i] ?? 0) ? [{ ...at, what: 'building', plot, name: nameOf(kind), level }] : []))];
  });
}

/** What a player sees now. News stay until they are seen, but what is gone is forgotten at once, so that building it again is news again. */
export function remember(yards: readonly Grown[], seen: Seen, looked: readonly YardKey[]): Seen {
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
export function useYardNews(yards: readonly Grown[] | null): { news: YardNews[]; look: (yard: YardKey) => void } {
  const [seen, setSeen] = useState(start);
  const keep = useCallback((next: Seen) => {
    setSeen(next);
    write(key, JSON.stringify(next));
  }, []);
  const next = yards && remember(yards, seen, []);
  const isNew = next !== null && Object.entries(next).some(([id, now]) => JSON.stringify(now) !== JSON.stringify(seen[id]));
  useEffect(() => { if (isNew) keep(next!); }, [isNew]);
  const news = useMemo(() => (yards ? newsOf(yards, seen) : []), [yards, seen]);
  return { news, look: (yard) => { if (yards) keep(remember(yards, seen, [yard])); } };
}
