import { useEffect, useRef, useState } from 'react';
import { type RoutePoint, getRoute } from '../api';

/** The lines of the roads that are known so far, by route. */
export type Roads = ReadonlyMap<number, RoutePoint[]>;

const retryAfter = 5000;
/** The mouse can run over a long list. Only where it stays is a road loaded. */
const settlesIn = 150;

/** Loads roads once each and keeps them. A road that the player only points at waits for a moment. */
export function useRoads(inUse: (number | null | undefined)[], pointed: number | null): Roads {
  const [roads, setRoads] = useState<Roads>(new Map());
  const requested = useRef(new Set<number>());
  const [attempt, setAttempt] = useState(0);

  const [settled, setSettled] = useState<number | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(pointed), settlesIn);
    return () => clearTimeout(timer);
  }, [pointed]);

  const wanted = [...new Set([...inUse, settled])].filter((id) => id != null).sort((a, b) => a - b).join();
  useEffect(() => {
    for (const id of wanted.split(',').filter(Boolean).map(Number)) {
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      getRoute(id).then((points) => setRoads((old) => new Map(old).set(id, points)), () => {
        requested.current.delete(id);
        setTimeout(() => setAttempt((n) => n + 1), retryAfter);
      });
    }
  }, [wanted, attempt]);
  return roads;
}
