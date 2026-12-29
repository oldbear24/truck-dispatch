import { type FormEvent, useContext, useState } from 'react';
import { Unknown } from '../api';
import { Cities, useCityName } from '../cities';
import { clock, duration } from '../format';
import { isOnlyFuel, reasonName } from '../fuel/closed';
import { upper } from '../fuel/words';
import { useLoaded } from '../hooks/useLoaded';
import { Trouble } from '../panels/Trouble';
import { stopText } from '../road/stops';
import { about } from '../shop/words';
import { SubmitButton } from './ActionDialog';
import { type AdminClosure, closeStop, getAdminClosures, openStop } from './api';
import { useAction } from './useAction';

const empty = { reason: '', city: '', hours: '6' };
/** Ten game days, which is the longest building work. */
const longest = 240;

interface Props {
  now: number;
  /** Game hours per real hour. */
  speed: number;
  /** Tells what has been done. */
  say: (text: string) => void;
}

/** Stops that are closed. Most of them close by themselves, and the admin can close some or open them again. */
export function Closures({ now, speed, say }: Props) {
  const cities = [...useContext(Cities).values()].sort((a, b) => a.name.localeCompare(b.name));
  const cityName = useCityName();
  const { data, error: failure, reload } = useLoaded(getAdminClosures);
  const [form, setForm] = useState(empty);
  const { run, isBusy, error } = useAction();
  const set = (part: Partial<typeof empty>) => setForm((old) => ({ ...old, ...part }));
  const reason = form.reason || data?.reasons[0] || '';
  const list = data?.now.filter((c) => c.endsAt > now) ?? [];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async (key) => {
      await closeStop({ reason, city: form.city, hours: Number(form.hours) }, key);
      setForm(empty); // so that another click cannot send it again
      reload();
      say(`${reasonName(reason)} at a stop near ${cityName(form.city)}. All players see it on the map now.`);
    });
  };
  // A server that closes no stops.
  if (failure instanceof Unknown && !data) return null;
  return (
    <div className="columns">
      <section>
        <h2>Close a stop</h2>
        <form className="fields" onSubmit={submit}>
          <div className="pair">
            <label>Why<select value={reason} onChange={(e) => set({ reason: e.target.value })} required>{data?.reasons.map((r) => <option key={r} value={r}>{reasonName(r)}</option>)}</select></label>
            <label>
              Near
              <select value={form.city} onChange={(e) => set({ city: e.target.value })} required>
                <option value="">Choose a city</option>
                {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          </div>
          <label>
            Game hours that it stays closed
            <input type="number" min={1} max={longest} step={1} value={form.hours} onChange={(e) => set({ hours: e.target.value })} required />
            <small>{Number(form.hours) > 0 && `${about((Number(form.hours) * 3_600_000) / speed)} of real time`}</small>
          </label>
          <div className="effect"><p>The server chooses a busy stop near the city. {isOnlyFuel(reason) ? 'Nobody can fill up there, but drivers can still take a break.' : 'Nobody can take a break or fill up there.'} Drivers on their way there find another place, and write to their company if it matters.</p></div>
          {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
          <div className="buttons"><SubmitButton isBusy={isBusy}>Close it now</SubmitButton></div>
        </form>
      </section>
      <section>
        <h2>Closed now</h2>
        {failure && <Trouble what="The list" isOld={data !== null} error={failure} onRetry={reload} />}
        {!data && !failure && <p className="hint" role="status">Loading the list…</p>}
        {data && list.length === 0 && <p className="hint">All stops are open.</p>}
        <ul className="rows">{list.map((c) => <Row key={c.id} closure={c} now={now} onOpened={() => { reload(); say(`${upper(stopText(c.stop))} is open again.`); }} />)}</ul>
      </section>
    </div>
  );
}

/** Each one has its own action, because a second try must not open another one. */
function Row({ closure: c, now, onOpened }: { closure: AdminClosure; now: number; onOpened: () => void }) {
  const { run, isBusy, error } = useAction();
  return (
    <li>
      <p><b>{reasonName(c.reason)}</b> at {stopText(c.stop)}{c.stop.name && c.stop.near && `, near ${c.stop.near}`} {c.byAdmin && <span className="tag">By an admin</span>}{c.onlyFuel && <> <span className="tag">Only fuel</span></>}</p>
      <p>Until {clock(c.endsAt)}, in {duration(c.endsAt - now)}.</p>
      {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
      <div className="buttons"><button type="button" className="plain" aria-disabled={isBusy} onClick={() => run(async (key) => { await openStop(c.id, key); onOpened(); })}>Open it again</button></div>
    </li>
  );
}
