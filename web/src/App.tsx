import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Me, type RoutePoint, type Trip, type Truck, type World, connect, getMe, getRoute, getWorld, signOut } from './api';
import { Entrance } from './Entrance';
import { Finance } from './Finance';
import { clock, duration, gameClock, money } from './format';
import type { Sorting } from './freight';
import { Load } from './Load';
import { MapArea } from './MapArea';
import { type Choice, Parked } from './Parked';
import { stageAt } from './progress';
import { Sign } from './Sign';
import { Tachograph, stageName } from './Tachograph';

const progress = (t: { departedAt: number; arrivesAt: number }, now: number) =>
  Math.min(1, Math.max(0, (now - t.departedAt) / (t.arrivesAt - t.departedAt)));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const [world, setWorld] = useState<World | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    Promise.all([getWorld(), getMe()]).then(([w, m]) => {
      if (!current) return;
      setMe(m);
      setWorld(w);
    }, (e) => current && setFailure(message(e)));
    return () => { current = false; };
  }, [attempt]);

  if (world && me) return <Game key={me.company.id} world={world} me={me} onLeave={() => setMe(null)} />;
  if (world) return <Entrance world={world} onEnter={setMe} />;
  if (!failure) return <p className="startup">Loading the world…</p>;
  return (
    <div className="startup" role="alert">
      <p>{failure}</p>
      <button type="button" className="action" onClick={() => { setFailure(null); setAttempt((n) => n + 1); }}>Try again</button>
    </div>
  );
}

function Game({ world, me, onLeave }: { world: World; me: Me; onLeave: () => void }) {
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [online, setOnline] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [choice, setChoice] = useState<Choice>(null);
  const [sorting, setSorting] = useState<Sorting>('perKm');
  const [inBank, setInBank] = useState(false);
  const bank = useRef<HTMLButtonElement>(null);
  const [planned, setPlanned] = useState<number | null>(null);
  const routes = useRoutes(trucks, planned);

  // The browser's clock can be wrong, so all times use the server's.
  const offset = useRef(world.now - Date.now());
  const now = useCallback(() => Date.now() + offset.current, []);
  const tick = useTick(now);

  useEffect(() => connect((m) => {
    offset.current = m.now - Date.now();
    setBalance(m.balance);
    setTrucks((old) => {
      const byId = new Map(old.map((t) => [t.id, t]));
      for (const t of m.trucks) byId.set(t.id, t);
      return [...byId.values()].sort((a, b) => a.id - b.id);
    });
    setSelected((s) => s ?? m.trucks.find((t) => t.companyId === me.company.id)?.id ?? null);
  }, setOnline, () => leave.current()), [me.company.id]);

  const leave = useRef(onLeave);
  leave.current = onLeave;
  const [leaving, setLeaving] = useState<string | null>(null);
  const goodbye = () => signOut().then(onLeave, (e) => setLeaving(message(e)));

  const fleet = trucks.filter((t) => t.companyId === me.company.id);
  const truck = fleet.find((t) => t.id === selected);
  const cities = useMemo(() => new Map(world.cities.map((c) => [c.id, c])), [world]);
  const name = (id: string | null) => (id && cities.get(id)?.name) || 'an unknown place';

  const select = (id: number) => {
    setSelected(id);
    setChoice(null);
    setInBank(false);
  };
  const goTo = (city: string) => {
    if (!truck?.cityId) return;
    setChoice(city === truck.cityId ? null : { to: city });
    setInBank(false);
  };
  // Plans are for the place where they were made.
  useEffect(() => setChoice(null), [truck?.cityId]);

  return (
    <div className="layout">
      <div className="panel">
        <header className="masthead">
          <h1>{me.company.name}</h1>
          <button ref={bank} type="button" className={balance !== null && balance < 0 ? 'balance is-bad' : 'balance'} aria-pressed={inBank} onClick={() => setInBank(!inBank)}>
            <span>{balance !== null && balance < 0 ? 'Overdrawn' : 'Bank'}</span> {balance === null ? '…' : money(balance)}
          </button>
          <p>Game time: {gameClock(world.epoch + (tick - world.epoch) * world.speed)}</p>
          <button type="button" className="quiet" onClick={goodbye}>Sign out</button>
        </header>
        <main className="screen">
          {leaving && <p className="notice" role="alert">{leaving}</p>}
          {!online && <p className="notice" role="status">Connection lost. Trucks keep driving while the page reconnects.</p>}

          {inBank ? <Finance balance={balance} cityName={name} onClose={() => { setInBank(false); bank.current?.focus(); }} /> : (
            <>
              <div className="fleet" role="group" aria-label="Trucks">
                {fleet.map((t) => (
                  <button key={t.id} type="button" aria-pressed={t.id === selected} aria-label={`Truck ${t.number}`} aria-describedby={`truck-${t.id}`} onClick={() => select(t.id)}>
                    <span className="truck-sign" aria-hidden="true"><span>{t.number}</span></span>
                    <span className="state" id={`truck-${t.id}`}>{t.trip ? `${stageName[t.trip.segments[stageAt(t.trip.segments, tick)]!.kind]}, to ${name(t.trip.to)}` : `In ${name(t.cityId)}`}</span>
                    <span className="when">{t.trip ? clock(t.trip.arrivesAt) : 'Ready'}</span>
                    {t.trip && <span className="progress"><i style={{ transform: `scaleX(${progress(t.trip, tick)})` }} /></span>}
                  </button>
                ))}
              </div>
              {truck?.trip && <OnTheRoad trip={truck.trip} city={name(truck.trip.to)} speed={world.speed} now={tick} />}
              {truck?.cityId && (
                <Parked truck={{ ...truck, cityId: truck.cityId }} cities={world.cities} cityName={name} choice={choice} onChoose={setChoice}
                  sorting={sorting} onSort={setSorting} speed={world.speed} now={tick} onRoute={setPlanned} />
              )}
            </>
          )}
        </main>
      </div>
      <MapArea cities={world.cities} trucks={trucks} routes={routes} companyId={me.company.id} selected={selected}
        shownRoute={truck?.trip?.routeId ?? planned} now={now} onSelectTruck={select} onSelectCity={goTo} />
    </div>
  );
}

function OnTheRoad({ trip, city, speed, now }: { trip: Trip; city: string; speed: number; now: number }) {
  return (
    <section aria-label={`Trip to ${city}`}>
      <Sign city={city} meters={trip.meters}
        detail={now < trip.arrivesAt ? `Done ${clock(trip.arrivesAt)}, in ${duration(trip.arrivesAt - now)}` : 'Finishing the delivery'} />
      {trip.cargo !== null && trip.tonnes !== null && trip.reward !== null && trip.income !== null && trip.dueAt !== null
        ? <Load cargo={trip.cargo} tonnes={trip.tonnes} reward={trip.reward} income={trip.income} dueAt={trip.dueAt} arrivesAt={trip.arrivesAt} />
        : <p className="waiting">The truck drives empty. Nobody pays for this trip.</p>}
      <Tachograph segments={trip.segments} speed={speed} now={now} />
    </section>
  );
}

/** Re-renders once a second and returns the server's time. */
function useTick(now: () => number): number {
  const [t, setT] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setT(now()), 1000);
    return () => clearInterval(timer);
  }, [now]);
  return t;
}

/** Loads the line of every route in use, once each. */
function useRoutes(trucks: Truck[], planned: number | null): ReadonlyMap<number, RoutePoint[]> {
  const [routes, setRoutes] = useState<ReadonlyMap<number, RoutePoint[]>>(new Map());
  const requested = useRef(new Set<number>());
  const wanted = [...new Set([...trucks.flatMap((t) => t.trip?.routeId ?? []), ...(planned === null ? [] : [planned])])].sort().join();
  useEffect(() => {
    let retry: number | undefined;
    const load = () => {
      for (const id of wanted.split(',').filter(Boolean).map(Number)) {
        if (requested.current.has(id)) continue;
        requested.current.add(id);
        getRoute(id).then(
          (points) => setRoutes((old) => new Map(old).set(id, points)),
          () => {
            requested.current.delete(id);
            retry = window.setTimeout(load, 5000);
          },
        );
      }
    };
    load();
    return () => clearTimeout(retry);
  }, [wanted]);
  return routes;
}
