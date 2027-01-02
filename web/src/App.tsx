import { useEffect, useMemo, useState } from 'react';
import { knowFerries, knowHome } from './ferry/ferries';
import { type Me, type Place, type World, getMe, getWorld } from './api';
import { Cities, isNotOpen, Places, withCities } from './cities';
import { Entrance } from './Entrance';
import { Game } from './Game';

const asksAgain = 3 * 60_000;

export function App() {
  const [world, setWorld] = useState<World | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [left, setLeft] = useState<'signedOut' | 'ended' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    Promise.all([getWorld(), getMe()]).then(([w, m]) => {
      if (!current) return;
      setMe(m);
      knowFerries(w.ferries ?? []);
      setWorld(w);
    }, (e) => current && setFailure(e instanceof Error ? e.message : String(e)));
    return () => { current = false; };
  }, [attempt]);

  // A city opens when somebody has given the server the new map, and nobody has to load the page again for that.
  const isWaiting = world?.cities.some(isNotOpen) === true;
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setInterval(() => { getWorld().then(({ cities, specialPlaces, ferries }) => { knowFerries(ferries ?? []); setWorld((old) => old && withCities(old, { cities, specialPlaces })); }, () => {}); }, asksAgain);
    return () => clearInterval(timer);
  }, [isWaiting]);

  const cities = useMemo(() => new Map(world?.cities.map((c) => [c.id, c])), [world]);
  knowHome(me ? cities.get(me.company.homeCity) : undefined);
  const places = useMemo(() => new Map(world && [...world.cities.flatMap((c) => c.places), ...(world.specialPlaces ?? []).map((p): Place => ({ ...p, kind: 'special' }))].map((p) => [p.id, p] as const)), [world]);
  if (world) {
    return (
      <Cities value={cities}>
        <Places value={places}>
          {me ? <Game key={me.company.id} world={world} me={me} onLeave={(how) => { setLeft(how); setMe(null); }} />
            : <Entrance world={world} left={left} onEnter={setMe} />}
        </Places>
      </Cities>
    );
  }
  if (!failure) return <p className="startup">Loading the world…</p>;
  return (
    <div className="startup" role="alert">
      <p>{failure}</p>
      <button type="button" className="action" onClick={() => { setFailure(null); setAttempt((n) => n + 1); }}>Try again</button>
    </div>
  );
}
