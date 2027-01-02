import { useEffect, useState } from 'react';
import { request } from '../api';
import type { TrainOnLand } from '../map/land';
import { plainLook } from '../garage/carriers/look';
import type { Line } from './api';
import { flightOf } from './flight';
import { wayWith } from './ground';
import { type LinePart, metersAt, type Way } from './way';

// The traffic of others on a line, and carriers of other players. It decides how long an own one waits, so the page shows exactly what the server knows.

export interface Movement {
  id: string;
  kind: Line['kind'];
  /** What it is, such as "passenger" or "goods". */
  model: string;
  /** A number for its colours. */
  look: number;
  isBack: boolean;
  isPlayer: boolean;
  /** The name of the company, only of a player. Missing on an older server, like the next one. */
  company?: string | null;
  /** A ship of a company behind the islands. Its metres count along that way, see `lineFor`. */
  isSheltered?: boolean;
  /** When it is at its goal. `parts` only tells the next hours. */
  arrivesAt?: number;
  parts: readonly LinePart[];
}
export interface Traffic { movements: readonly Movement[]; /** How much is taken, 0 to 1, for the next hours. */ busy: readonly { startsAt: number; where: string; share: number }[] }

export const getTraffic = (line: Line['id'], from: number, to: number) => request<Traffic>(`/api/lines/${line}/traffic?from=${Math.round(from)}&to=${Math.round(to)}`);

/** Whether it is there now. Nobody sees it before its first part and after its last one. */
export const isThere = ({ parts }: Pick<Movement, 'parts'>, now: number): boolean => parts.length > 0 && parts[0]!.startsAt <= now && now < parts.at(-1)!.endsAt;

/** Where it is now, in the same way as an own one. */
export function spotOfOther({ kind, parts, isBack }: Movement, line: Way, now: number): { way: Way; meters: number; isBack: boolean } {
  if (kind === 'plane') return flightOf(parts, line, isBack, now);
  return { way: wayWith(line, parts.flatMap((p) => p.ground?.way ?? [])), meters: metersAt(parts, now), isBack };
}
export function otherOnLand(movement: Movement, line: Way, now: number, id?: Line['id']): TrainOnLand {
  const { way, isBack } = spotOfOther(movement, line, now);
  // Barriers look a few seconds ahead
  const head = (later: number) => spotOfOther(movement, line, now + later).meters;
  return { id: id ? `${id}.${movement.id}` : movement.id, kind: movement.kind, ...(id && { line: id }), way, head, isBack, look: plainLook[movement.kind], loads: [], other: { model: movement.model, look: movement.look } };
}

/**
 * Two lines can share an airport, and both tell about the same planes of others there. Each of them is only once in all lists, on the first line that has it.
 * Trains and boats have such names, too, but those of two lines are never the same ones, even with the same name.
 */
export function eachOnce(all: ReadonlyMap<Line['id'], readonly Movement[]>, order: readonly Line['id'][]): ReadonlyMap<Line['id'], readonly Movement[]> {
  const seen = new Set<string>();
  return new Map(order.flatMap((line): [Line['id'], readonly Movement[]][] => {
    const list = all.get(line);
    return list ? [[line, list.filter((m) => { if (m.kind !== 'plane' || m.isPlayer) return true; if (seen.has(m.id)) return false; seen.add(m.id); return true; })]] : [];
  }));
}

/** The server tells so much at once, in hours of the game. */
const window = 2;
/** At most so often, and after a failure. In real milliseconds. */
const [least, again] = [20_000, 60_000];

/** The others on the lines where the company has something, always some time ahead. An older server has none. */
export function useTraffic(ids: readonly Line['id'][], isShown: boolean, speed: number, now: () => number): ReadonlyMap<Line['id'], readonly Movement[]> {
  const [all, setAll] = useState<ReadonlyMap<Line['id'], readonly Movement[]>>(new Map());
  const key = ids.join();
  useEffect(() => {
    if (!isShown || !key) return;
    let isOver = false;
    const timers = new Set<number>();
    const ask = async (id: Line['id']) => {
      const long = (window * 3_600_000) / Math.max(1, speed);
      let next = Math.max(least, long * 0.4);
      try {
        const { movements } = await getTraffic(id, now() - long * 0.05, now() + long * 0.95);
        if (!isOver) setAll((old) => new Map(old).set(id, movements));
      } catch { next = again; }
      if (!isOver) { const timer = globalThis.setTimeout(() => { timers.delete(timer as unknown as number); void ask(id); }, next); timers.add(timer as unknown as number); }
    };
    for (const id of key.split(',') as Line['id'][]) void ask(id);
    return () => { isOver = true; for (const t of timers) clearTimeout(t); };
  }, [key, isShown, speed, now]);
  return all;
}
