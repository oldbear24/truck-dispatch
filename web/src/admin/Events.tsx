import { type FormEvent, useState } from 'react';
import { useCityName } from '../cities';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Trouble } from '../panels/Trouble';
import { list } from '../phone/away';
import { about, realTime } from '../shop/words';
import { ActionDialog, SubmitButton } from './ActionDialog';
import { type AdminEvent, endEvent, getEvents, startEvent, stopEvent } from './api';
import { Borders } from './Borders';
import { Closures } from './Closures';
import { useOutcome } from './Outcome';
import { Troubles } from './Troubles';
import { useAction } from './useAction';
import { when } from './when';

/** In game days, as on the server. */
const longest = 28;
const empty = { hasWarning: true, isLong: false, days: '10', reason: '' };
const stateName: Record<AdminEvent['state'], string> = { warning: 'Announced', active: 'Now', recovery: 'Getting better', over: 'Over' };

/** Events for all players: the drought, trouble on the roads, and stops that are closed. */
export function Events({ now, speed }: { now: number; speed: number }) {
  const cityName = useCityName();
  const { data, error: failure, reload } = useLoaded(getEvents);
  const { outcome, say, clear } = useOutcome();
  const [form, setForm] = useState(empty);
  const [changing, setChanging] = useState<{ event: AdminEvent; how: 'end' | 'stop' } | null>(null);
  const [end, setEnd] = useState('');
  const { run, isBusy, error } = useAction();
  const set = (part: Partial<typeof empty>) => setForm((old) => ({ ...old, ...part }));
  const running = data?.find((e) => e.state !== 'over');
  const close = () => { setChanging(null); setEnd(''); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async (key) => {
      await startEvent({ kind: 'drought', hasWarning: form.hasWarning, days: form.isLong ? Number(form.days) : null }, form.reason, key);
      setForm(empty); // so that another click cannot send it again
      reload();
      say(form.hasWarning ? 'All players see the warning now.' : 'The drought has started, and the first loads are on the market.');
    });
  };
  return (
    <div className="scroll">
      {outcome}
      <div className="columns">
        <section>
          <h2>Start a drought</h2>
          {running ? <p className="hint">There is one already. You can start the next one when it is over, or stop it.</p> : (
            <form className="fields" onSubmit={submit}>
              <label>
                It starts
                <select value={form.hasWarning ? 'warning' : 'now'} onChange={(e) => set({ hasWarning: e.target.value === 'warning' })}>
                  <option value="warning">One game day after a warning</option>
                  <option value="now">At once</option>
                </select>
                <small>A game day is {about(realTime(1, speed))} of real time.</small>
              </label>
              <div className="pair">
                <label>
                  It lasts
                  <select value={form.isLong ? 'days' : 'secret'} onChange={(e) => set({ isLong: e.target.value === 'days' })}>
                    <option value="secret">8 to 12 game days, only the server knows</option>
                    <option value="days">As long as I say</option>
                  </select>
                </label>
                {form.isLong && <label>Game days<input type="number" min={1} max={longest} step={1} value={form.days} onChange={(e) => set({ days: e.target.value })} required /></label>}
              </div>
              <label>
                Reason (optional)
                <input value={form.reason} onChange={(e) => set({ reason: e.target.value })} maxLength={200} autoComplete="off" />
                <small>Only for the log.</small>
              </label>
              <div className="effect">
                <p>Berlin, Dresden and Magdeburg send many more loads by truck. Every player sees it on Home and on the map, and all of them together work on one goal.</p>
              </div>
              {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
              <div className="buttons"><SubmitButton isBusy={isBusy}>{form.hasWarning ? 'Announce a drought' : 'Start a drought'}</SubmitButton></div>
            </form>
          )}
        </section>
        <section>
          <h2>Events so far</h2>
          <p className="hint">If the server plans something by itself, it is a surprise for you, too.</p>
          {failure && <Trouble what="The list" isOld={data !== null} error={failure} onRetry={reload} />}
          {!data && !failure && <p className="hint" role="status">Loading the events…</p>}
          {data?.length === 0 && <p className="hint">Nothing has happened yet.</p>}
          <ul className="rows">
            {data?.map((e) => (
              <li key={e.id}>
                <p><b>Drought</b> <span className="tag">{stateName[e.state]}</span></p>
                <p>{list(e.cities.map(cityName))}. {e.startsAt > now ? 'Starts' : 'Started'} {when(e.startsAt)}{e.endsAt !== null ? `, ${e.endsAt > now ? 'ends' : 'ended'} ${when(e.endsAt)}` : ', and only the server knows the end'}.</p>
                <p className="hint">{e.tonnes} of {e.goalTonnes} t delivered{e.helpers.length > 0 && `. Most by ${e.helpers[0]!.company}`}.</p>
                {e.state !== 'over' && (
                  <div className="buttons">
                    {(e.state === 'warning' || e.state === 'active') && <button type="button" className="plain" onClick={() => { clear(); setChanging({ event: e, how: 'end' }); }}>Choose the end</button>}
                    <button type="button" className="danger" onClick={() => { clear(); setChanging({ event: e, how: 'stop' }); }}><Icon name="warning" />Stop it</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <Borders say={say} />
      <Troubles now={now} speed={speed} say={say} />
      <Closures now={now} speed={speed} say={say} />
      {changing?.how === 'end' && (
        <ActionDialog title="Choose the end of the drought" submit="Save the end" reason="optional" reasonHint="Only for the log." onClose={close}
          action={async ({ reason }) => {
            await endEvent(changing.event.id, new Date(end).getTime(), reason);
            close();
            reload();
            say('The end is saved. Players do not see it before.');
          }}
          effect={() => <p>After that the rivers need about {about(realTime(4, speed))} to recover. If the companies reach the goal earlier, it ends earlier.</p>}>
          <label>It ends<input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} required /><small>At most {about(realTime(longest, speed))} from now.</small></label>
        </ActionDialog>
      )}
      {changing?.how === 'stop' && (
        <ActionDialog title="Stop the drought" submit="Stop it now" isDangerous reason="optional" reasonHint="Only for the log." onClose={close}
          action={async ({ reason }) => {
            await stopEvent(changing.event.id, reason);
            close();
            reload();
            say('The drought is over.');
          }}
          effect={() => <p>{changing.event.state === 'warning' ? 'The warning goes away, and the drought never comes.' : 'There are no new loads for it. Those on the market and on the road stay as they are, and are paid as promised.'}</p>} />
      )}
    </div>
  );
}
