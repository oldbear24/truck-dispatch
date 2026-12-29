import { useMemo } from 'react';
import { type Closure, getClosures } from '../api';
import { useLoaded } from '../hooks/useLoaded';

const none: Closure[] = [];

/**
 * The stops that are closed now.
 * @param version From the live connection. Another number means that something has changed. Null with a server that closes nothing.
 */
export function useClosures(version: number | null, now: number): Closure[] {
  const { data } = useLoaded(async () => (version === null ? none : await getClosures()), version, true);
  // They end by themselves, and nobody tells that.
  const open = data?.filter((c) => c.endsAt > now).length ?? 0;
  return useMemo(() => (open ? data!.filter((c) => c.endsAt > now) : none), [data, open]);
}
