import { useEffect, useRef, useState } from 'react';
import { getGreatRoads, type Truck } from '../api';
import { whereabouts } from '../fleet';
import { useLoaded } from '../hooks/useLoaded';

/** The server looks at a trip some seconds after its arrival, and sends no message. So the page asks twice, in milliseconds. */
const asksAfter = [8000, 25_000];

/** The badges of the company, the newest first. */
export function useGreatRoads(fleet: Truck[]) {
  const where = whereabouts(fleet);
  const [asked, setAsked] = useState(0);
  const isFirst = useRef(true);
  useEffect(() => {
    if (isFirst.current) { isFirst.current = false; return; }
    const timers = asksAfter.map((after) => setTimeout(() => setAsked((n) => n + 1), after));
    return () => timers.forEach(clearTimeout);
  }, [where]);
  return useLoaded(getGreatRoads, asked, true);
}

/** A big truck cannot get there: the road is too narrow or closed for it. */
const onlyVans: ReadonlySet<string> = new Set(['hochtor', 'ruegen', 'blanka', 'redzinski']);
export const isOnlyForVans = (id: string): boolean => onlyVans.has(id);
