// Where parked vehicles stand on the map, above their city or their place. From near by, each one has its own sign. From far away, a row of ten would
// reach over half a country, so most of them are in one sign with their number.

/** How near the map is: the whole of it, a region, or so near that one sees the places of a city. */
export type Level = 'all' | 'region' | 'near';
export const levelAt = (zoom: number): Level => (zoom >= 9 ? 'near' : zoom >= 6.5 ? 'region' : 'all');
/** So many of the own vehicles have a sign of their own beside each other. Of all others, a single one has. */
const ownSigns = { all: 1, region: 3 } as const;

/** A vehicle that stands in a city, or a train, a plane or a boat at its stop. */
export interface Standing { id: number; companyId: number; /** Null for one on its way. */ cityId: string | null; placeId: string | null }

/** One sign. */
export interface Stand<T> {
  /** Its place in the row, counted from 0. */
  row: number;
  /** Everybody in it, if it stands for more than one vehicle. */
  group?: readonly T[];
}

/** The signs of all vehicles that stand in a city, by the vehicle that shows it. One without a stand has no sign, because another one shows it. */
export function standsOf<T extends Standing>(trucks: readonly T[], companyId: number, level: Level, selected: number | null = null): Map<number, Stand<T>> {
  const waiting = new Map<string, { own: T[]; others: T[] }>();
  for (const t of trucks) {
    if (t.cityId === null) continue;
    const at = (level === 'near' && t.placeId) || t.cityId;
    let there = waiting.get(at);
    if (!there) waiting.set(at, there = { own: [], others: [] });
    (t.companyId === companyId ? there.own : there.others).push(t);
  }
  const stands = new Map<number, Stand<T>>();
  for (const { own, others } of waiting.values()) {
    let row = 0;
    const show = (list: readonly T[], most: number) => {
      if (list.length <= most) for (const t of list) stands.set(t.id, { row: row++ });
      else stands.set(list[0]!.id, { row: row++, group: list });
    };
    if (level === 'near') { show(own, Infinity); show(others, Infinity); continue; }
    // The player looks at this one, so it never vanishes among the others.
    const chosen = [...own, ...others].find((t) => t.id === selected);
    if (chosen) show([chosen], 1);
    show(own.filter((t) => t !== chosen), ownSigns[level]);
    show(others.filter((t) => t !== chosen), 1);
  }
  return stands;
}

/** What a sign for several vehicles says. `what` is what all of them are. */
export function groupText(group: readonly { name: string }[], isOwn: boolean, what = 'vehicles'): string {
  return isOwn ? `${group.length} of your ${what}: ${group.map((t) => t.name).join(', ')}` : `${group.length} vehicles of other companies`;
}

/** Pixels between two vehicles that stand side by side. */
const apart = 38;
/** From far away, those at one stop or on one ship lie on each other like cards. One sees that there are several, and they take no more room. */
export const shiftOf = (row: number, isNear: boolean): number => (isNear ? row * apart : Math.min(row, 3) * 5);
