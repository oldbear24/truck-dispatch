import { useEffect, useMemo, useState } from 'react';
import { type Me, type World, getMe, getWorld } from './api';
import { Cities, Places } from './cities';
import { Entrance } from './Entrance';
import { Game } from './Game';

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
      setWorld(w);
    }, (e) => current && setFailure(e instanceof Error ? e.message : String(e)));
    return () => { current = false; };
  }, [attempt]);

  const cities = useMemo(() => new Map(world?.cities.map((c) => [c.id, c])), [world]);
  const places = useMemo(() => new Map(world?.cities.flatMap((c) => c.places.map((p) => [p.id, p] as const))), [world]);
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
