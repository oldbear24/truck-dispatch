import { useCityName } from '../cities';
import { clock, past, plural } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { getServer } from './api';
import { eventName, failureText, problemsOf, size } from './health';
import { when } from './when';

/** Whether the server is all right, and what to do if it is not. */
export function Overview() {
  const cityName = useCityName();
  const { data: s, error, reload } = useLoaded(getServer);
  const problems = s ? problemsOf(s) : [];
  return (
    <div className="scroll">
      {error && <Trouble what="The state of the server" isOld={s !== null} error={error} onRetry={reload} />}
      {!s && !error && <p className="hint" role="status">Asking the server…</p>}
      {s && (
        <>
          <div className={problems.length > 0 ? 'verdict is-bad' : 'verdict'}>
            <Icon name={problems.length > 0 ? 'warning' : 'done'} />
            <h2>{problems.length === 0 ? 'Everything is all right' : `${plural(problems.length, 'thing')} ${problems.length === 1 ? 'needs' : 'need'} attention`}</h2>
            <p>Checked at {clock(s.now)}. <button type="button" className="quiet" onClick={reload}>Check again</button></p>
          </div>
          {problems.length > 0 && <ul className="problems">{problems.map((p) => <li key={p.title}><h3>{p.title}</h3><p>{p.text}</p></li>)}</ul>}
          <div className="figures">
            <p><b>{s.players}</b> {s.players === 1 ? 'player' : 'players'}<small>{s.playersToday} of them here in the last 24 hours</small></p>
            <p><b>{s.trucksOnTheRoad}</b> {s.trucksOnTheRoad === 1 ? 'vehicle' : 'vehicles'} on the road</p>
            <p><b>{s.failedEvents.length >= 50 ? '50+' : s.failedEvents.length}</b> failed {s.failedEvents.length === 1 ? 'event' : 'events'}</p>
          </div>
          <dl className="facts">
            <dt>Routing engine</dt><dd>{s.router.answers ? `Answers in ${s.router.tookMs} ms` : `Does not answer${s.router.error ? ` (${s.router.error})` : ''}`}</dd>
            <dt>Version</dt><dd>{s.version ?? 'Unknown'}</dd>
            <dt>Running since</dt><dd>{past(s.startedAt)}</dd>
            <dt>Database</dt><dd>{size(s.databaseBytes)}</dd>
            <dt>Backups</dt><dd>{s.backup.lastAt !== null && `The last one: ${when(s.backup.lastAt)}. `}{s.backup.note}</dd>
          </dl>
          {s.failedEvents.length > 0 && (
            <section>
              <h3>What failed</h3>
              <ul className="rows">
                {s.failedEvents.map((e) => (
                  <li key={e.id}>
                    <b>{failureText(e, cityName)}</b>
                    <p>{plural(e.attempts, 'try', 'tries')} since {when(e.runAt)}{e.retryAt !== null && `, the next one at ${clock(e.retryAt)}`}.</p>
                    <p><code>{e.error}</code></p>
                    {e.kind === 'segment_end' && <p><Link to={{ panel: 'admin', part: 'players' }}>Find the stuck vehicle among the players</Link></p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h3>What happens next</h3>
            <p className="hint">Trips and markets go on by timed events. The server works through them on its own.</p>
            <dl className="facts">
              {s.waitingEvents.map((w) => (
                <div key={w.kind}><dt>{eventName[w.kind] ?? w.kind}</dt><dd>{w.count} waiting, the next one at {clock(w.nextAt)}{w.overdue > 0 && <b className="is-bad">, {w.overdue} late</b>}</dd></div>
              ))}
              {s.waitingEvents.length === 0 && <><dt>Nothing</dt><dd>No event is waiting.</dd></>}
            </dl>
          </section>
        </>
      )}
    </div>
  );
}
