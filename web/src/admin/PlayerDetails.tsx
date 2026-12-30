import { type ReactNode, useState } from 'react';
import type { Me, World } from '../api';
import { useCityName } from '../cities';
import { exactMoney, past } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Trouble } from '../panels/Trouble';
import { titleOf } from '../trailers/words';
import { TruckSign, VehicleName } from '../TruckSign';
import { type PlayerTruck, getPlayer, placesOf } from './api';
import { useOutcome } from './Outcome';
import { type Act, PlayerAction } from './PlayerAction';
import { Tags } from './Players';
import { truckText } from './trucks';
import { when } from './when';
import { buildingsOf, sitesOf } from './yards';
import { sizeNames } from '../yards/words';

interface Props {
  id: number;
  /** Finds the player faster, if the list has the name. */
  username?: string;
  me: Me;
  world: World;
  /** Something about the player is different now. */
  onChange: () => void;
}

/** One player with the company, and everything that an admin can do for them. */
export function PlayerDetails({ id, username, me, world, onChange }: Props) {
  const cityName = useCityName();
  const { data, error, reload } = useLoaded(async () => ({ player: await getPlayer(id, username) }), id);
  const { outcome, say, clear } = useOutcome();
  const [act, setAct] = useState<Act | null>(null);
  const start = (next: Act) => {
    clear();
    setAct(next);
  };
  const p = data?.player;
  if (!p) {
    return (
      <>
        {error && <Trouble what="The player" isOld={false} error={error} onRetry={reload} />}
        {!error && <p className="hint" role="status">{data ? 'There is no such player.' : 'Loading the player…'}</p>}
      </>
    );
  }
  const spot = ({ city, place }: PlayerTruck) => placesOf(world, city ?? '').find((k) => k.id === place)?.name;
  return (
    <div className="player">
      {outcome}
      {error && <Trouble what="The player" isOld error={error} onRetry={reload} />}
      <header>
        <h2>{p.username}</h2>
        <Tags player={p} />
        <p>{p.company.name}, from {cityName(p.company.homeCity)}</p>
      </header>
      {p.lock && <p className="notice">Locked since {when(p.lock.since)}. Reason: {p.lock.reason}</p>}
      <dl className="facts">
        <dt>Balance</dt><dd className={p.balance < 0 ? 'is-bad' : undefined}>{exactMoney(p.balance)}</dd>
        <dt>Last visit</dt><dd>{p.lastVisitAt === null ? 'Unknown' : `${past(p.lastVisitAt)}, give or take an hour`}</dd>
        <dt>Signed up</dt><dd>{past(p.signedUpAt)}</dd>
        <dt>Recovery code</dt><dd>{p.hasRecoveryCode ? 'Has one' : 'Has none, so only you can help with a forgotten password'}</dd>
      </dl>
      <div className="buttons">
        <button type="button" className="plain" onClick={() => start({ kind: 'give' })}>Give money</button>
        <Danger onClick={() => start({ kind: 'take' })}>Take money</Danger>
        <button type="button" className="plain" onClick={() => start({ kind: 'rename' })}>Rename the company</button>
        <button type="button" className="plain" onClick={() => start({ kind: 'plate' })}>Take back a number plate</button>
      </div>
      <section>
        <h3>Vehicles</h3>
        <ul className="rows">
          {p.trucks.map((t) => (
            <li key={t.id} className="truck-row">
              <TruckSign number={t.number} type={t.type} />
              <div>
                <p><b><VehicleName vehicle={t} /></b>: {truckText(t, cityName)}{spot(t) && `, at ${spot(t)}`}</p>
                <p className="hint">{t.driver === null ? 'Nobody drives it' : `Driver: ${t.driver}`}{t.isLeased && ', leased'}{t.trailer === null && t.type === 'truck' && ', without a trailer'}{t.look.sign && `, with the text “${t.look.sign}”`}</p>
                {t.hasNext && <p className="hint">Has booked a next load.</p>}
                {t.trouble !== null && <p className="is-bad">Stuck: {t.trouble}</p>}
              </div>
              <div className="buttons">
                <Danger onClick={() => start({ kind: 'move', truck: t })}>Move<span className="sr-only"> {t.name}</span></Danger>
                <Danger onClick={() => start({ kind: 'reset', truck: t })}>Reset<span className="sr-only"> the name or look of {t.name}</span></Danger>
              </div>
            </li>
          ))}
        </ul>
        {p.trucks.length === 0 && <p className="hint">This company has no vehicles.</p>}
      </section>
      {!!p.trailers?.length && (
        <section>
          <h3>Trailers</h3>
          <ul className="rows">
            {p.trailers.map((t) => (
              <li key={t.id} className="with-type"><Icon name={t.kind} /><span><b>{titleOf(t)}</b>: {t.truck !== null ? `behind ${p.trucks.find((k) => k.id === t.truck)?.name ?? 'a truck'}` : `stands in ${cityName(t.city ?? '')}`}{t.isLeased && ', leased'}</span></li>
            ))}
          </ul>
        </section>
      )}
      {!!p.yards?.length && (
        <section>
          <h3>Yards</h3>
          <ul className="rows">
            {p.yards.map((y) => (
              <li key={y.id} className="truck-row">
                <Icon name="home" />
                <div>
                  <p><b>{cityName(y.city)}</b>: {sizeNames[y.size].toLowerCase()}{y.site && `, ${y.site.name}`}</p>
                  <p className="hint">{buildingsOf(y).join(', ') || 'Nothing stands there yet'}</p>
                  {sitesOf(y).length > 0 && <p className="hint">Is being built: {sitesOf(y).join(', ')}</p>}
                </div>
                {sitesOf(y).length > 0 && <div className="buttons"><button type="button" className="plain" onClick={() => start({ kind: 'finish', yard: y })}>Finish it now<span className="sr-only"> in {cityName(y.city)}</span></button></div>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>Account</h3>
        {p.isAdmin ? <p className="hint">This is an admin. Nobody can lock an admin or give them a new password here. For that, take the name out of ADMIN and restart the server.</p> : (
          <div className="buttons">
            <Danger onClick={() => start({ kind: 'password' })}>New password</Danger>
            {p.lock && <button type="button" className="plain" onClick={() => start({ kind: 'unlock' })}>Unlock</button>}
            <Danger onClick={() => start({ kind: 'lock' })}>{p.lock ? 'Change the reason of the lock' : 'Lock'}</Danger>
          </div>
        )}
      </section>
      {act && (
        <PlayerAction act={act} player={p} me={me} world={world} onClose={() => setAct(null)} onChange={() => { reload(); onChange(); }}
          onDone={(text) => {
            setAct(null);
            say(text);
          }} />
      )}
    </div>
  );
}

function Danger({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" className="danger" onClick={onClick}><Icon name="warning" /><span>{children}</span></button>;
}
