import { carChanged } from '../car/useCar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Call, type Heard, type MessageCount, type ServiceTruck, type Trailer, type Trouble, type Truck, type World, type Yard, connect } from '../api';
import { type Arrival, type Running, findArrivals } from '../arrivals';
import { useClock } from './useClock';

interface Options {
  world: World;
  companyId: number;
  /** One of the player's trucks has just finished a trip. */
  onArrival: (a: Arrival) => void;
  onSignedOut: () => void;
}

const none: never[] = [];
/** They are in every message, but the map only draws them again after a change. */
type Listed = Trouble[] | Trailer[] | Heard[] | Yard[] | ServiceTruck[] | Call[] | null;
const isSame = (a: Listed, b: Listed) => JSON.stringify(a) === JSON.stringify(b);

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
  /** What is on the roads. It stays empty with a server that does not know it, and the messages null. */
  const [troubles, setTroubles] = useState<Trouble[]>(none);
  /** What drivers have warned of on the radio. */
  const [radio, setRadio] = useState<Heard[]>(none);
  /** Changes when another player has said something on the CB radio near by. Null with a server that has no CB radio. */
  const [cb, setCb] = useState<number | null>(null);
  /** Changes with the stops that are closed. Null with a server that closes none. */
  const [closures, setClosures] = useState<number | null>(null);
  /** Of the own company. Null with a server that has no trailers. */
  const [trailers, setTrailers] = useState<Trailer[] | null>(null);
  /** The same, with a server that has no yards. */
  const [yards, setYards] = useState<Yard[] | null>(null);
  /** Changes with the yards of everybody. Null with a server that has none. */
  const [yardMap, setYardMap] = useState<number | null>(null);
  /** The own ones, and those of others on the road. */
  const [serviceTrucks, setServiceTrucks] = useState<ServiceTruck[]>(none);
  const [calls, setCalls] = useState<Call[]>(none);
  const [messageCount, setMessageCount] = useState<MessageCount | null>(null);
  /** Changes with everything about the own trains. Null where the server has none. */
  const [lineNews, setLineNews] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const running = useRef<Running>(new Map());

  useEffect(() => connect((m, isFirst) => {
    set(m.now);
    setBalance(m.balance);
    setUnreadLetters(m.unreadLetters ?? null);
    setTroubles((old) => (isSame(old, m.troubles ?? none) ? old : m.troubles ?? none));
    setRadio((old) => (isSame(old, m.radio ?? none) ? old : m.radio ?? none));
    setClosures(m.closures ?? null);
    setCb(m.cb ?? null);
    setTrailers((old) => (isSame(old, m.trailers ?? null) ? old : m.trailers ?? null));
    setYards((old) => (isSame(old, m.yards ?? null) ? old : m.yards ?? null));
    setYardMap(m.yardMap ?? null);
    setLineNews(m.lines ?? null);
    carChanged(m.carNews);
    setServiceTrucks((old) => (isSame(old, m.serviceTrucks ?? none) ? old : m.serviceTrucks ?? none));
    // The time of arrival gets later with every message, but the way stays as long as it is.
    const waiting = (m.calls ?? none).map(({ thereAt, ...c }): Call => ({ ...c, takes: Math.round((thereAt - m.now) / 1000) * 1000 }));
    setCalls((old) => (isSame(old, waiting) ? old : waiting));
    setMessageCount(m.messages ?? null);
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
  /** The same for a trailer. */
  const dropTrailer = useCallback((id: number) => setTrailers((old) => old?.filter((t) => t.id !== id) ?? null), []);
  return { trucks, fleet, drop, trailers, dropTrailer, yards, yardMap, serviceTrucks, calls, balance, unreadLetters, troubles, radio, cb, closures, messageCount, lineNews, isOnline, now, tick };
}
