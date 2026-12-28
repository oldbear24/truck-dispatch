import { type FormEvent, useContext, useState } from 'react';
import { Cities, useCityName } from '../cities';
import { clock, duration, plural } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Trouble } from '../panels/Trouble';
import { troubleName } from '../road/causes';
import { about } from '../shop/words';
import { SubmitButton } from './ActionDialog';
import { type AdminTrouble, endTrouble, getTroubles, startTrouble } from './api';
import { useAction } from './useAction';

const empty = { kind: '', city: '', hours: '3', delay: '30' };

interface Props {
  now: number;
  /** Game hours per real hour. */
  speed: number;
  /** Tells what has been done. */
  say: (text: string) => void;
}

/** Trouble on the roads. Most of it comes by itself, and the admin can add some or end it. */
export function Troubles({ now, speed, say }: Props) {
  const cities = [...useContext(Cities).values()].sort((a, b) => a.name.localeCompare(b.name));
  const cityName = useCityName();
  const { data, error: failure, reload } = useLoaded(getTroubles);
  const [form, setForm] = useState(empty);
  const { run, isBusy, error } = useAction();
  const set = (part: Partial<typeof empty>) => setForm((old) => ({ ...old, ...part }));
  const kind = form.kind || data?.kinds[0] || '';
  /** Nobody may know where the police stands, and how long it takes is a rule. */
  const isCheck = kind === 'weight_check';
  const list = data?.now.filter((t) => t.endsAt > now) ?? [];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async (key) => {
      await startTrouble({ kind, city: form.city, hours: Number(form.hours), delayMinutes: Number(form.delay) }, key);
      setForm(empty); // so that another click cannot send it again
      reload();
      say(isCheck ? `The police has a scale near ${cityName(form.city)} now. No player can see it.` : `${troubleName(kind)} near ${cityName(form.city)}. All players see it on the map now.`);
    });
  };
  return (
    <div className="columns">
      <section>
        <h2>Start trouble on the road</h2>
        <form className="fields" onSubmit={submit}>
          <div className="pair">
            <label>What<select value={kind} onChange={(e) => set({ kind: e.target.value })} required>{data?.kinds.map((k) => <option key={k} value={k}>{troubleName(k)}</option>)}</select></label>
            <label>
              Near
              <select value={form.city} onChange={(e) => set({ city: e.target.value })} required>
                <option value="">Choose a city</option>
                {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          </div>
          <div className="pair">
            <label>
              Game hours that it stays
              <input type="number" min={1} max={12} step={1} value={form.hours} onChange={(e) => set({ hours: e.target.value })} required />
              <small>{Number(form.hours) > 0 && `${about((Number(form.hours) * 3_600_000) / speed)} of real time`}</small>
            </label>
            {!isCheck && <label>
              Game minutes that each vehicle waits
              <input type="number" min={5} max={120} step={1} value={form.delay} onChange={(e) => set({ delay: e.target.value })} required />
              <small>{Number(form.delay) > 0 && `${duration((Number(form.delay) * 60_000) / speed)} of real time`}</small>
            </label>}
          </div>
          <div className="effect"><p>{isCheck ? 'The server puts it at a real parking place near the city. Every truck that comes by waits 10 game minutes, and one that is too heavy pays a fine. No player sees it before that. You play too, so now you know something that the others do not.' : 'The server puts it on a busy road near the city. Drivers on their way there write to their company.'}</p></div>
          {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
          <div className="buttons"><SubmitButton isBusy={isBusy}>Start it now</SubmitButton></div>
        </form>
      </section>
      <section>
        <h2>On the roads now</h2>
        {failure && <Trouble what="The list" isOld={data !== null} error={failure} onRetry={reload} />}
        {!data && !failure && <p className="hint" role="status">Loading the list…</p>}
        {data && list.length === 0 && <p className="hint">All roads are free.</p>}
        <ul className="rows">{list.map((t) => <Row key={t.id} trouble={t} onEnded={() => { reload(); say(t.kind === 'weight_check' ? `The police near ${t.near} has packed up its scale.` : `The road near ${t.near} is free again.`); }} />)}</ul>
      </section>
    </div>
  );
}

/** Each one has its own action, because a second try must not end another one. */
function Row({ trouble: t, onEnded }: { trouble: AdminTrouble; onEnded: () => void }) {
  const { run, isBusy, error } = useAction();
  return (
    <li>
      <p><b>{troubleName(t.kind)}</b> near {t.near} {t.byAdmin && <span className="tag">By an admin</span>}{t.kind === 'weight_check' && <> <span className="tag">Secret</span></>}</p>
      <p>Until {clock(t.endsAt)}. Each vehicle waits {plural(t.delayMinutes, 'game minute')}.</p>
      {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
      <div className="buttons"><button type="button" className="plain" aria-disabled={isBusy} onClick={() => run(async (key) => { await endTrouble(t.id, key); onEnded(); })}>End it now</button></div>
    </li>
  );
}
