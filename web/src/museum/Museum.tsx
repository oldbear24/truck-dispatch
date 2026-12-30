import { useEffect, useState } from 'react';
import { Failed } from '../Failed';
import { exactMoney, money } from '../format';
import { modelOf, VehiclePicture } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { useLoaded } from '../hooks/useLoaded';
import { Trouble } from '../panels/Trouble';
import { useRefused } from '../used/useRefused';
import { type Exhibit, getMuseum, type Museum, setStands } from './api';
import './museum.css';
import { earnsOf, guestOf, standName, ticketOf, withExhibit } from './words';

/** @param trigger Changes when the vehicles of the company have done something, because then others can go in. */
export function MuseumStation({ yard, trigger }: { yard: number; trigger: string }) {
  const { data, error, reload } = useLoaded(() => getMuseum(yard), `${yard} ${trigger}`);
  if (!data) return error ? <Trouble what="The museum" isOld={false} error={error} onRetry={reload} /> : <p className="hint" role="status">Looking for the light switch…</p>;
  return <MuseumPart yard={yard} museum={data} onChanged={reload} />;
}

interface Props {
  yard: number;
  museum: Museum;
  onChanged: () => void;
}

/** Who stands where in the museum, and what visitors pay to see them. */
export function MuseumPart({ yard, museum: known, onChanged }: Props) {
  // An answer of the server is newer than what was loaded before.
  const [latest, setLatest] = useState<Museum | null>(null);
  useEffect(() => setLatest(null), [known]);
  const museum = latest ?? known;
  const { stands, exhibits, entrance, visitors, costs, billDays } = museum;
  const [open, setOpen] = useState<number | null>(null);
  const { run, isBusy, failure, clear } = useDecision(`museum-${yard}`);
  useRefused(failure, onChanged);
  const at = (id: number | null) => exhibits.find((e) => e.id === id);
  const ticket = ticketOf(museum, stands);
  const put = async (place: number, id: number | null) => {
    const next = withExhibit(stands, place, id);
    const answer = await run(next, (key) => setStands(yard, next, key));
    if (!answer) return;
    setLatest(answer);
    setOpen(null);
    onChanged();
  };
  const shown = stands.flatMap((id) => at(id) ?? []);
  return (
    <div className="museum">
      {ticket > 0 ? (
        <dl className="ticket">
          <div className="price"><dt>A visitor pays</dt><dd>{exactMoney(ticket)}</dd></div>
          <div><dt>To come in</dt><dd>{exactMoney(entrance)}</dd></div>
          {shown.map((e) => <div key={e.id}><dt>For {e.name}</dt><dd>{exactMoney(e.adds)}</dd></div>)}
        </dl>
      ) : <p className="notice is-calm">Nobody pays to see empty stands. Choose who gets the first place.</p>}
      <p className="hint">{ticket > 0 ? `About ${visitors} visitors come every game day. That is ${money(earnsOf(museum))} in ${billDays} game days, and the building costs ${money(costs)}.` : `The building costs ${money(costs)} in ${billDays} game days.`}</p>
      <h3>On the stands</h3>
      <ul className="stands">
        {stands.map((id, i) => {
          const e = at(id);
          return (
            <li key={i}>
              <button type="button" className={e ? 'stand' : 'stand is-free'} aria-expanded={open === i} onClick={() => { setOpen(open === i ? null : i); clear(); }}>
                {e ? <VehiclePicture vehicle={guestOf(e)} width={84} height={54} alt="" /> : <span className="empty-stand" aria-hidden="true"><Icon name="in" /></span>}
                <span className="stand-name">{standName(i, stands.length)}</span>
                <b>{e?.name ?? 'Free'}</b>
                <span className="what">{open === i ? 'Close' : e ? 'Change' : 'Choose'}</span>
              </button>
              {open === i && <Choice museum={museum} place={i} isBusy={isBusy} onPut={(next) => put(i, next)} />}
              {open === i && <Failed failure={failure} />}
            </li>
          );
        })}
      </ul>
      <p className="hint">A vehicle in the museum does not drive and costs nothing. It keeps its diary, and it can come out again at any time.</p>
    </div>
  );
}

function Choice({ museum: { exhibits, stands }, place, isBusy, onPut }: { museum: Museum; place: number; isBusy: boolean; onPut: (id: number | null) => void }) {
  const now = stands[place] ?? null;
  // First those that can go in, then those on other stands, and the most interesting ones on top.
  const rank = (e: Exhibit) => (e.why !== null ? 2 : stands.includes(e.id) ? 1 : 0);
  const others = exhibits.filter((e) => e.id !== now).toSorted((a, b) => rank(a) - rank(b) || b.adds - a.adds);
  return (
    <ul className="exhibits">
      {others.map((e) => {
        const from = stands.indexOf(e.id);
        return (
          <li key={e.id}>
            <button type="button" aria-disabled={isBusy || e.why !== null} onClick={() => { if (!isBusy && e.why === null) onPut(e.id); }}>
              <b>{e.name} <small>{modelOf(e.model).name}</small></b>
              <span className="adds">+{exactMoney(e.adds)}</span>
              <span className="because">{e.why ?? (from >= 0 ? `Stands ${standName(from, stands.length).toLowerCase()} now` : e.because[0])}</span>
            </button>
          </li>
        );
      })}
      {now !== null && <li><button type="button" className="out" aria-disabled={isBusy} onClick={() => onPut(null)}><b>Take {exhibits.find((e) => e.id === now)?.name} out</b><span className="because">It stands in the yard then, and can drive again.</span></button></li>}
    </ul>
  );
}
