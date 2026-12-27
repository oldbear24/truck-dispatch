import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Truck, type World, connect } from '../api';
import { type Arrival, type Running, findArrivals } from '../arrivals';
import { useClock } from './useClock';

interface Options {
  world: World;
  companyId: number;
  /** One of the player's trucks has just finished a trip. */
  onArrival: (a: Arrival) => void;
  onSignedOut: () => void;
}

/** Everything that the server tells by itself: the trucks, the bank balance and the time. */
export function useLive(options: Options) {
  const { world, companyId } = options;
  const latest = useRef(options);
  latest.current = options;
  const { now, tick, set } = useClock(world.now);
  /** Of all companies. */
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  /** Null until the server says it, and with a server that has no letters. */
  const [unreadLetters, setUnreadLetters] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const running = useRef<Running>(new Map());

  useEffect(() => connect((m, isFirst) => {
    set(m.now);
    setBalance(m.balance);
    setUnreadLetters(m.unreadLetters ?? null);
    setTrucks((old) => {
      // A vehicle that was sold while the page was offline is missing in the first message.
      const byId = new Map(isFirst ? [] : old.map((t) => [t.id, t]));
      for (const t of m.trucks) byId.set(t.id, t);
      for (const id of m.gone ?? []) byId.delete(id);
      return [...byId.values()].sort((a, b) => a.id - b.id);
    });
    const found = findArrivals(running.current, m.trucks.filter((t) => t.companyId === companyId), m.now, isFirst);
    running.current = found.running;
    found.arrivals.forEach(latest.current.onArrival);
  }, setIsOnline, () => latest.current.onSignedOut()), [companyId, set]);

  const fleet = useMemo(() => trucks.filter((t) => t.companyId === companyId), [trucks, companyId]);
  /** A vehicle that has just been sold or given back, before the server tells everybody. */
  const drop = useCallback((id: number) => setTrucks((old) => old.filter((t) => t.id !== id)), []);
  return { trucks, fleet, drop, balance, unreadLetters, isOnline, now, tick };
}
