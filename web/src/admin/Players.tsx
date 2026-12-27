import { useDeferredValue, useEffect, useState } from 'react';
import type { Me, World } from '../api';
import { useCityName } from '../cities';
import { money } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { type Player, findPlayers } from './api';
import { PlayerDetails } from './PlayerDetails';
import { fleetText } from './trucks';

interface Props {
  /** The account in the address. */
  chosen?: number;
  me: Me;
  world: World;
}

/** Finds players, and shows one of them. */
export function Players({ chosen, me, world }: Props) {
  const cityName = useCityName();
  const [text, setText] = useState('');
  const [{ search, pages }, setAsked] = useState({ search: '', pages: 1 });
  const { data, error, reload } = useLoaded(() => findPlayers(search, pages), `${pages} ${search}`);
  const wanted = useDeferredValue(text.trim());
  useEffect(() => {
    const timer = setTimeout(() => setAsked((old) => (old.search === wanted ? old : { search: wanted, pages: 1 })), 300);
    return () => clearTimeout(timer);
  }, [wanted]);
  return (
    <div className={chosen === undefined ? 'split' : 'split is-chosen'}>
      <div className="list">
        <div className="fields">
          <label>
            Find a player
            <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Username or company" autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </label>
        </div>
        {error && <Trouble what="The list" isOld={data !== null} error={error} onRetry={reload} />}
        {!data && !error && <p className="hint" role="status">Loading the players…</p>}
        {data && (
          <>
            <p className="hint" role="status">{data.total === 0 ? 'Nobody has this in the username or the company name.' : data.players.length < data.total ? `The first ${data.players.length} of ${data.total}` : `${data.total} found`}</p>
            <ul className="players">
              {data.players.map((p) => (
                <li key={p.id}>
                  <Link to={{ panel: 'admin', part: 'players', player: p.id }} data-choice={`player-${p.id}`} aria-current={p.id === chosen || undefined}>
                    <span><b>{p.username}</b> <b>{money(p.balance)}</b></span>
                    <span><small>{p.company.name}</small> <small>{fleetText(p.trucks, cityName)}</small></span>
                    <Tags player={p} />
                  </Link>
                </li>
              ))}
            </ul>
            {data.players.length < data.total && <button type="button" className="plain" onClick={() => setAsked({ search, pages: pages + 1 })}>Show more</button>}
          </>
        )}
      </div>
      <section className="details" aria-label="Player" tabIndex={-1}>
        {chosen !== undefined && <div className="back is-for-phones"><button type="button" className="quiet" onClick={() => leave()}><Icon name="back" />All players</button></div>}
        <div className="scroll">
          {chosen === undefined ? <p className="hint">Choose a player to see the company and to help.</p>
            : <PlayerDetails key={chosen} id={chosen} username={data?.players.find((p) => p.id === chosen)?.username} me={me} world={world} onChange={reload} />}
        </div>
      </section>
    </div>
  );
}

export function Tags({ player: { isAdmin, lock, trucks } }: { player: Player }) {
  const isStuck = trucks.some((t) => t.trouble !== null);
  if (!isAdmin && !lock && !isStuck) return null;
  return (
    <span className="tags">
      {isAdmin && <span className="tag">Admin</span>}
      {lock && <span className="tag is-bad">Locked</span>}
      {isStuck && <span className="tag is-bad"><Icon name="warning" />A vehicle is stuck</span>}
    </span>
  );
}
