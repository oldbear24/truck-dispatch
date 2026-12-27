import { useEffect, useReducer } from 'react';
import { type RoutePoint, getRoute } from '../api';

/** The lines of the roads that are known so far, by route. */
export type Roads = ReadonlyMap<number, RoutePoint[]>;

/** A road never changes, so every panel can use what another one has loaded. */
const known = new Map<number, RoutePoint[]>();
const loading = new Set<number>();
const waiting = new Set<() => void>();
const retryAfter = 5000;

/** Loads roads once each and keeps them. */
export function useRoads(wanted: (number | null | undefined)[]): Roads {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const missing = [...new Set(wanted)].filter((id) => id != null && !known.has(id)).join();
  useEffect(() => {
    if (!missing) return;
    waiting.add(redraw);
    const load = () => missing.split(',').map(Number).forEach((id) => {
      if (loading.has(id) || known.has(id)) return;
      loading.add(id);
      getRoute(id).then((points) => { known.set(id, points); }, () => {}).finally(() => {
        loading.delete(id);
        waiting.forEach((w) => w());
      });
    });
    load();
    const timer = setInterval(load, retryAfter); // for the ones that failed
    return () => {
      waiting.delete(redraw);
      clearInterval(timer);
    };
  }, [missing]);
  return known;
}
