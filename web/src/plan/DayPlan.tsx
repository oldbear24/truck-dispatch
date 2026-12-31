import { useState } from 'react';
import type { City, DraftStep, Truck } from '../api';
import { hour, zooms } from '../board/axis';
import { useNames } from '../cities';
import { isNotOpen } from '../cities';
import { stepsOf, whereabouts } from '../fleet';
import { clock, duration, kilometres, money, plural } from '../format';
import { goodsText } from '../freight';
import { Icon } from '../Icon';
import { emptyMeters } from '../legs';
import { Link } from '../Link';
import { tripEnds } from '../names';
import { Trouble } from '../panels/Trouble';
import { truckState } from '../text';
import { TruckSign } from '../TruckSign';
import './plan.css';
import { PlanLine } from './PlanLine';
import type { Item, useDraft } from './useDraft';
import { reasonText, spareText, stepTitle } from './words';

interface Props {
  truck: Truck;
  plan: ReturnType<typeof useDraft>;
  cities: readonly City[];
  homeCity: string;
  /** The cities whose loads the company sees. */
  visible: ReadonlySet<string>;
  now: number;
  isPhone: boolean;
}

/** Changes whenever the draft of a truck has to be worked out again. */
export const draftTrigger = (truck: Truck | undefined) => (truck ? `${whereabouts([truck])} ${truck.trip?.arrivesAt} ${truck.driver?.name}` : '');

/** The next time that a clock shows this hour. */
export function nextAt(clockHour: number, after: number): number {
  const at = new Date(after).setHours(clockHour, 0, 0, 0);
  return at > after ? at : new Date(after).setHours(clockHour + 24, 0, 0, 0);
}

/** The plan for the day of one truck: what it has to do already, and what the player thinks about. */
export function DayPlan({ truck, plan, cities, homeCity, visible, now, isPhone }: Props) {
  const names = useNames();
  const [zoom, setZoom] = useState(isPhone ? 0 : 1);
  const { draft, items, error, note, isBusy, isBooking } = plan;
  const booked = stepsOf(truck);
  const end = draft?.all.to ?? truck.trip?.to ?? truck.cityId;
  const isEndSeen = end !== null && visible.has(end);
  const endsAt = Math.max(now, draft?.all.endsAt ?? truck.trip?.arrivesAt ?? now);
  const canBook = draft !== null && items.length > 0 && !isBusy && draft.why === null;
  return (
    <section className="day-plan" aria-label={`The day of ${truck.name}`}>
      <header className="dispatch-head">
        <div>
          <Link to={{ panel: 'board', truck: truck.id }} className="quiet"><Icon name="back" />All vehicles</Link>
          <h2><TruckSign number={truck.number} type={truck.type} /> The day of {truck.name}</h2>
          <p className="hint">Click a load on the left, and it comes to the end of the plan. Nothing is booked before you say so.</p>
        </div>
        <div className="zoom" role="group" aria-label="Time in the plan">
          <button type="button" className="tool" aria-label="Show more hours" title="Show more hours" aria-disabled={zoom === 0} onClick={() => setZoom(Math.max(0, zoom - 1))}><Icon name="out" /></button>
          <button type="button" className="tool" aria-label="Show fewer hours, but larger" title="Show fewer hours, but larger" aria-disabled={zoom === zooms.length - 1} onClick={() => setZoom(Math.min(zooms.length - 1, zoom + 1))}><Icon name="in" /></button>
        </div>
      </header>
      {error && <Trouble what="The plan" isOld={draft !== null} error={error} onRetry={plan.reload} />}
      <PlanLine truck={truck} items={items} now={now} perHour={zooms[zoom]!} />
      <ol className="plan-steps" aria-label="The steps of the plan" aria-busy={isBusy}>
        <li className="plan-now"><span className="plan-n"><Icon name="trucks" /></span><p><b>{truckState(truck, now, names)}</b>{truck.trip && <span>Arrives {clock(truck.trip.arrivesAt)}</span>}</p></li>
        {booked.map((s, i) => (
          <li key={s.step ?? s.freightId} className="is-booked">
            <span className="plan-n">{i + 1}</span>
            <div className="plan-what"><b>{s.kind === 'drive' ? `Empty to ${tripEnds(names, s).to.name}` : `${tripEnds(names, s).from.name} to ${tripEnds(names, s).to.name}`}</b><span>Booked{s.cargo !== null && `. ${goodsText(s.cargo, s.tonnes ?? 0)}`}</span></div>
            <div className="plan-when"><b>{clock(s.departsAt)} to {clock(s.arrivesAt)}</b>{s.time && <span className={s.time.spareMs < 0 ? 'is-bad' : undefined}>{spareText(s.time)}</span>}</div>
            <div className="plan-money"><b className={s.profit < 0 ? 'is-bad' : undefined}>{money(s.profit)}</b></div>
          </li>
        ))}
        {items.map((item, i) => <Step key={item.key} item={item} n={booked.length + i + 1} isFirst={i === 0} isLast={i === items.length - 1} isBusy={isBusy} plan={plan} at={i} />)}
      </ol>
      {draft && items.length === 0 && <p className="plan-empty">Nothing is planned here yet.</p>}
      {draft?.why && <p className="notice">{draft.why}</p>}
      <AddStep cities={cities} homeCity={homeCity} from={end} after={endsAt} onAdd={plan.add} />
      {end !== null && !isEndSeen && items.length > 0 && <p className="hint">You see the loads of {names.city(end)} when this step has moved up.</p>}
      <footer className="plan-sum">
        {note && <p className="notice" role="alert">{note}</p>}
        {draft && items.length > 0 && (
          <dl>
            <div><dt>Empty</dt><dd>{kilometres(draft.sum.emptyMeters)}</dd></div>
            <div><dt>Customers pay</dt><dd>{money(draft.sum.income)}</dd></div>
            <div><dt>Costs</dt><dd>{money(draft.sum.costs)}</dd></div>
            {draft.sum.late > 0 && <div><dt>Late</dt><dd className="is-bad">{plural(draft.sum.late, 'load')}</dd></div>}
            {draft.sum.endsAt !== null && <div><dt>Ends</dt><dd>{clock(draft.sum.endsAt)}</dd></div>}
            <div className="plan-left"><dt>Left for you</dt><dd className={draft.sum.profit < 0 ? 'is-bad' : undefined}>{money(draft.sum.profit)}</dd></div>
          </dl>
        )}
        <div className="buttons">
          <button type="button" className="action" aria-disabled={!canBook || isBooking} onClick={() => { if (canBook) void plan.book(); }}>{isBooking ? 'One moment…' : isBusy ? 'Working it out…' : 'Book it all'}</button>
          {items.length > 0 && <button type="button" className="plain" onClick={plan.clear}>Clear the draft</button>}
        </div>
      </footer>
    </section>
  );
}

function Step({ item: { key, step, view }, n, at, isFirst, isLast, isBusy, plan }: { item: Item; n: number; at: number; isFirst: boolean; isLast: boolean; isBusy: boolean; plan: ReturnType<typeof useDraft> }) {
  const names = useNames();
  const shown = view ?? ({ ...step, state: 'ok', why: null, plan: null, time: null } as NonNullable<typeof view>);
  const title = stepTitle(shown, names);
  const quote = view?.plan;
  const isBad = view !== null && view.state !== 'ok';
  const reason = view?.time && reasonText(view.time);
  const empty = quote ? emptyMeters(quote.legs) : 0;
  return (
    <li className={['is-draft', isBad && 'is-wrong', view?.time && view.time.spareMs < 0 && 'is-late', isBusy && 'is-old'].filter(Boolean).join(' ')}>
      <span className="plan-n">{n}</span>
      <div className="plan-what">
        <b>{title}</b>
        {step.kind === 'load' && shown.kind === 'load' && shown.load && <span>{goodsText(shown.load.cargo, shown.load.tonnes)}. Deliver by {clock(shown.load.dueAt)}</span>}
        {view?.why && <span className="is-bad">{view.why.charAt(0).toUpperCase() + view.why.slice(1)}.</span>}
        {reason && <span className="is-bad">{reason}</span>}
      </div>
      <div className="plan-when">
        {quote && <b>{clock(quote.departsAt)} to {clock(quote.arrivesAt)}</b>}
        {view?.time && <span className={view.time.spareMs < 0 ? 'is-bad' : undefined}>{spareText(view.time)}</span>}
        {!view && <span>Working it out…</span>}
      </div>
      <div className="plan-money">
        {quote && <><b className={quote.profit < 0 ? 'is-bad' : undefined}>{money(quote.profit)}</b><span>{empty > 0 && `${kilometres(empty)} empty, `}fuel {money(quote.costs.fuel)}</span></>}
      </div>
      <div className="plan-tools">
        <button type="button" className="tool" aria-label={`Move step ${n} up`} title="Earlier" aria-disabled={isFirst} onClick={() => { if (!isFirst) plan.move(key, at - 1); }}><Icon name="up" /></button>
        <button type="button" className="tool" aria-label={`Move step ${n} down`} title="Later" aria-disabled={isLast} onClick={() => { if (!isLast) plan.move(key, at + 1); }}><Icon name="down" /></button>
        <button type="button" className="tool" aria-label={`Take step ${n} out: ${title}`} title="Take it out" onClick={() => plan.remove(key)}><Icon name="close" /></button>
      </div>
    </li>
  );
}

/** Everything that is no load: an empty drive, a rest, and the way home for the night. */
function AddStep({ cities, homeCity, from, after, onAdd }: { cities: readonly City[]; homeCity: string; from: string | null; after: number; onAdd: (steps: DraftStep[]) => void }) {
  const names = useNames();
  const morning = nextAt(7, after);
  return (
    <div className="plan-add" role="group" aria-label="Add a step">
      <label>Drive empty to{' '}
        <select value="" onChange={(e) => { if (e.target.value) onAdd([{ kind: 'drive', to: e.target.value }]); }}>
          <option value="">choose a city</option>
          {cities.filter((c) => !isNotOpen(c) && c.id !== from).toSorted((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <button type="button" className="plain" onClick={() => onAdd([{ kind: 'rest', until: after + 2 * hour }])}>Rest {duration(2 * hour)}</button>
      {from !== homeCity && <button type="button" className="plain" onClick={() => onAdd([{ kind: 'drive', to: homeCity }, { kind: 'rest', until: morning }])}>Home to {names.city(homeCity)} until {clock(morning)}</button>}
    </div>
  );
}
