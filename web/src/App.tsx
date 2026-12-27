import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type City, type Quote, type RoutePoint, type Truck, type World, connect, getQuote, getRoute, getWorld, isMapReady, newKey, sendTruck } from './api';
import { clock, duration, gameClock, kilometres } from './format';
import { MapView } from './MapView';
import { stageAt } from './progress';
import { Tachograph, stageName } from './Tachograph';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const [world, setWorld] = useState<World | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    getWorld().then((w) => current && setWorld(w), (e) => current && setFailure(message(e)));
    return () => { current = false; };
  }, [attempt]);

  if (world) return <Game world={world} />;
  if (!failure) return <p className="startup">Loading the world…</p>;
  return (
    <div className="startup" role="alert">
      <p>{failure}</p>
      <button type="button" className="action" onClick={() => { setFailure(null); setAttempt((n) => n + 1); }}>Try again</button>
    </div>
  );
}

function Game({ world }: { world: World }) {
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [online, setOnline] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ quote: Quote; key: string } | null>(null);
  const mapReady = useMapReady();
  const routes = useRoutes(trucks, plan?.quote.routeId);

  // The browser's clock can be wrong, so all times use the server's.
  const offset = useRef(world.now - Date.now());
  const now = useCallback(() => Date.now() + offset.current, []);
  const tick = useTick(now);

  useEffect(() => connect((m) => {
    offset.current = m.now - Date.now();
    setTrucks((old) => {
      const byId = new Map(old.map((t) => [t.id, t]));
      for (const t of m.trucks) byId.set(t.id, t);
      return [...byId.values()].sort((a, b) => a.id - b.id);
    });
    setSelected((s) => s ?? m.trucks[0]?.id ?? null);
  }, setOnline), []);

  const truck = trucks.find((t) => t.id === selected);
  const cities = useMemo(() => new Map(world.cities.map((c) => [c.id, c])), [world]);
  const name = (id: string | null) => (id && cities.get(id)?.name) || 'an unknown place';

  const select = (id: number) => {
    setSelected(id);
    setDestination(null);
    setPlan(null);
  };
  const choose = (id: string | null) => {
    if (!truck || truck.trip || id === truck.cityId) return;
    setDestination(id);
    setPlan(null);
  };

  return (
    <div className="layout">
      <main className="panel">
        <header className="masthead">
          <h1>Truck Dispatch</h1>
          <p>Game time: {gameClock(world.epoch + (tick - world.epoch) * world.speed)}</p>
        </header>
        {!online && <p className="notice" role="status">Connection lost. Trucks keep driving while the page reconnects.</p>}

        <div className="fleet" role="group" aria-label="Trucks">
          {trucks.map((t) => (
            <button key={t.id} type="button" aria-pressed={t.id === selected} onClick={() => select(t.id)}>
              <strong>{t.name}</strong>
              <span>{t.trip ? `${stageName[t.trip.segments[stageAt(t.trip.segments, tick)]!.kind]}, to ${name(t.trip.to)}` : `In ${name(t.cityId)}`}</span>
            </button>
          ))}
        </div>

        {truck?.trip && (
          <section aria-label={`${truck.name}'s trip`}>
            <Sign city={name(truck.trip.to)} meters={truck.trip.meters}
              detail={tick < truck.trip.arrivesAt ? `Done ${clock(truck.trip.arrivesAt)}, in ${duration(truck.trip.arrivesAt - tick)}` : 'Finishing the delivery'} />
            <Tachograph segments={truck.trip.segments} speed={world.speed} now={tick} />
          </section>
        )}
        {truck && !truck.trip && !destination && (
          <Destinations from={name(truck.cityId)} cities={world.cities.filter((c) => c.id !== truck.cityId)} onChoose={choose} />
        )}
        {truck && !truck.trip && destination && (
          <Planner key={`${truck.id}/${truck.cityId}/${destination}`} speed={world.speed} truck={truck} to={destination} city={name(destination)}
            plan={plan} onPlan={setPlan} onBack={() => choose(null)} onSent={() => { setDestination(null); setPlan(null); }} />
        )}
      </main>
      {mapReady && (
        <MapView cities={world.cities} trucks={trucks} routes={routes} selected={selected}
          shownRoute={truck?.trip?.routeId ?? plan?.quote.routeId ?? null} now={now} onSelectTruck={select} onSelectCity={choose} />
      )}
      {mapReady === false && (
        <p className="map map-waiting" role="status">The server is still preparing the map. It appears here as soon as it is ready.</p>
      )}
    </div>
  );
}

/** The motorway distance board: pick where the truck goes next. */
function Destinations({ from, cities, onChoose }: { from: string; cities: City[]; onChoose: (id: string) => void }) {
  return (
    <section aria-labelledby="destinations">
      <h2 id="destinations">Where to from {from}?</h2>
      <ul className="board">
        {cities.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onChoose(c.id)}>
              <span>{c.name}</span>
              <abbr title={c.country === 'CZ' ? 'Czechia' : 'Germany'}>{c.country === 'CZ' ? 'CZ' : 'D'}</abbr>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface PlannerProps {
  speed: number;
  truck: Truck;
  to: string;
  city: string;
  plan: { quote: Quote; key: string } | null;
  onPlan: (p: { quote: Quote; key: string }) => void;
  onBack: () => void;
  onSent: () => void;
}

function Planner({ speed, truck, to, city, plan, onPlan, onBack, onSent }: PlannerProps) {
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    // One key per plan: sending it twice still starts only one trip.
    getQuote(truck.id, to).then((quote) => current && onPlan({ quote, key: newKey() }), (e) => current && setError(message(e)));
    return () => { current = false; };
  }, [truck.id, to, attempt, onPlan]);

  const send = async () => {
    if (!plan) return;
    setSending(true);
    setError(null);
    try {
      await sendTruck(truck.id, to, plan.key);
      onSent();
    } catch (e) {
      setError(message(e));
      setSending(false);
    }
  };

  const took = plan && plan.quote.arrivesAt - plan.quote.departsAt;
  return (
    <section aria-label={`Trip to ${city}`}>
      <Sign city={city} meters={plan?.quote.meters}
        detail={took ? `${duration(took)} with loading, breaks and unloading` : error ? '' : 'Planning the route…'} />
      {plan && <Tachograph segments={plan.quote.segments} speed={speed} />}
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="actions">
        {plan || !error
          ? <button type="button" className="action" disabled={!plan || sending} onClick={send}>Send to {city}</button>
          : <button type="button" className="action" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Plan again</button>}
        <button type="button" className="quiet" onClick={onBack}>Other destinations</button>
      </div>
    </section>
  );
}

function Sign({ city, meters, detail }: { city: string; meters?: number; detail: string }) {
  return (
    <div className="sign">
      <h2>{city}</h2>
      {meters !== undefined && <p className="distance">{kilometres(meters)}</p>}
      <p className="detail">{detail}</p>
    </div>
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

/** Undefined until the first answer, then checks again until the map exists. */
function useMapReady(): boolean | undefined {
  const [ready, setReady] = useState<boolean>();
  useEffect(() => {
    let timer: number | undefined;
    let current = true;
    const check = async () => {
      const ok = await isMapReady();
      if (!current) return;
      setReady(ok);
      if (!ok) timer = window.setTimeout(check, 10_000);
    };
    check();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, []);
  return ready;
}

/** Loads the line of every route in use, once each. */
function useRoutes(trucks: Truck[], planned: number | undefined): ReadonlyMap<number, RoutePoint[]> {
  const [routes, setRoutes] = useState<ReadonlyMap<number, RoutePoint[]>>(new Map());
  const requested = useRef(new Set<number>());
  const wanted = [...new Set([...trucks.flatMap((t) => t.trip?.routeId ?? []), ...(planned === undefined ? [] : [planned])])].sort().join();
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
