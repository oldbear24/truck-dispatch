import type { Leg, Segment, Stop, StopKind } from '../api';

/** Without a name: "a rest area". */
const kindText: Record<StopKind, string> = { services: 'motorway services', rest_area: 'a rest area', parking: 'a truck park', fuel: 'a fuel station', port: 'a port' };

export const stopKindName: Record<StopKind, string> = { services: 'Services', rest_area: 'Rest area', parking: 'Truck park', fuel: 'Fuel station', port: 'Port' };

/** "Rasthof Dresdner Tor", or for most of them "a rest area near Nossen". */
export function stopText({ name, kind, near }: Pick<Stop, 'name' | 'kind' | 'near'>): string {
  if (name) return name;
  return `${kindText[kind] ?? 'a parking place'}${near ? ` near ${near}` : ''}`;
}

/** The same in two lines, for the map. */
export const stopLines = ({ name, kind, near, fuel }: Stop): [title: string, detail: string] => {
  const kindName = stopKindName[kind] ?? 'Stop';
  const detail = [name && kindName, near && `near ${near}`].filter(Boolean).join(' ') + (fuel && kind !== 'fuel' ? ', with fuel' : '');
  return [name || kindName, detail.replace(/^, /, '').replace(/^./, (c) => c.toUpperCase())];
};

/** Where a vehicle stands during a stage: at a real stop, at a place of the trip, or somewhere on the road. */
export type Spot = { stop: Stop } | { place: string | null } | 'road';

const isStanding = ({ kind }: Segment) => kind === 'break' || kind === 'rest' || kind === 'park' || kind === 'refuel';

export function spotAt(segments: Segment[], i: number, legs: Pick<Leg, 'fromPlace' | 'toPlace'>[]): Spot {
  const s = segments[i]!;
  if (s.stop) return { stop: s.stop };
  const drives = (list: Segment[]) => list.some((d) => d.kind === 'drive' && d.leg === s.leg);
  if (!drives(segments.slice(0, i))) return { place: legs[s.leg]?.fromPlace ?? null };
  if (!drives(segments.slice(i + 1))) return { place: legs[s.leg]?.toPlace ?? null };
  return 'road';
}

/** Whether a drive leads to a stop away from the road, or back from it. Null for all others. */
export function wayOf(segments: Segment[], i: number): 'to' | 'back' | null {
  const s = segments[i]!;
  if (s.kind !== 'drive' || !s.stop || s.detour == null) return null;
  // The way back is another road than the one to the stop, and begins after the driver has stood there.
  const start = segments.findIndex((d) => d.kind === 'drive' && d.detour === s.detour);
  const before = segments[start - 1];
  return before && isStanding(before) && before.stop?.id === s.stop.id ? 'back' : 'to';
}

/** The stops of a trip, each one once, in their order. */
export function stopsOf(segments: Segment[] = []): Stop[] {
  return [...new Map(segments.flatMap((s) => (isStanding(s) && s.stop ? [[s.stop.id, s.stop] as const] : []))).values()];
}
