import { type ReactNode, useRef, useState } from 'react';
import { type City, type DraftStep, sentence, type Truck } from '../api';
import { hour } from '../board/axis';
import { isNotOpen, useNames } from '../cities';
import { type Planned, stepsOf } from '../fleet';
import { clock, kilometres, money, plural } from '../format';
import { goodsText } from '../freight';
import { usePostcards } from '../cards/postcards';
import { Icon } from '../Icon';
import { emptyMeters } from '../legs';
import { Link } from '../Link';
import { tripEnds } from '../names';
import { Trouble } from '../panels/Trouble';
import { truckState } from '../text';
import { TruckSign } from '../TruckSign';
import './plan.css';
import { closer, PlanLine } from './PlanLine';
import { FetchTrailer, hasOptions, StepOptions } from './StepOptions';
import { CancelStep, RestBefore } from './steps';
import { isStuck, type Item } from './desk';
import type { useDraft } from './useDraft';
import { WhenField } from './WhenField';
import { dueText, lastRestText, leftText, reasonText, spanText, spareText, stepTitle, stuckText } from './words';

type Plan = ReturnType<typeof useDraft>;
interface Props {
  truck: Truck;
  plan: Plan;
  cities: readonly City[];
  homeCity: string;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  isPhone: boolean;
  onCancelled: (truck: Truck, step: Planned) => void;
}

/** The next time that a clock shows this hour. */
export function nextAt(clockHour: number, after: number): number {
  const at = new Date(after).setHours(clockHour, 0, 0, 0);
  return at > after ? at : new Date(after).setHours(clockHour + 24, 0, 0, 0);
}

/** The plan for the day of one truck: what it has to do already, and what the player thinks about. */
export function DayPlan({ truck, plan, cities, homeCity, speed, now, isPhone, onCancelled }: Props) {
  const names = useNames();
  const [zoom, setZoom] = useState(1);
  const [wasBooked, setBooked] = useState(false);
  const { draft, items, error, note, isBusy, isBooking } = plan;
  const booked = stepsOf(truck);
  const end = draft?.all.to ?? truck.trip?.to ?? truck.cityId;
  const endsAt = Math.max(now, draft?.all.endsAt ?? truck.trip?.arrivesAt ?? now);
  const stuck = items.flatMap((item, i) => (isStuck(item) ? [booked.length + i + 1] : []));
  // The server books all or nothing, and a rest alone is nothing to book.
  const hasTrip = items.some((i) => i.step.kind !== 'rest');
  const canBook = draft !== null && hasTrip && stuck.length === 0 && !isBusy && !isBooking && draft.why === null;
  const bookButton = useRef<HTMLButtonElement>(null);
  const [wasCleaned, setCleaned] = useState(0);
  // Both are only true until something new is in the plan.
  if (wasCleaned > 0 && stuck.length > 0) setCleaned(0);
  if (wasBooked && items.length > 0) setBooked(false);
  /** The buttons go away with the last step, so the keyboard stays in the panel. */
  const toPanel = () => bookButton.current?.closest<HTMLElement>('.panel')?.focus();
  const clean = () => {
    // This button goes away. The next thing to do is to book what is left.
    if (stuck.length < items.length) bookButton.current?.focus();
    else toPanel();
    setCleaned(stuck.length);
    plan.clean();
  };
  return (
    <section className="day-plan" aria-label={`The day of ${truck.name}`}>
      <header className="dispatch-head">
        <div>
          <Link to={{ panel: 'board', truck: truck.id }} className="quiet with-icon"><Icon name="back" />All vehicles</Link>
          <h2><TruckSign number={truck.number} type={truck.type} /> The day of {truck.name}</h2>
          <p className="hint">{isPhone ? 'Tap a load below' : 'Click a load on the left'}, and it comes to the end of the plan. Nothing is booked before you press “Book it all”.</p>
        </div>
        <div className="zoom" role="group" aria-label="Time in the plan">
          <button type="button" className="tool" aria-label="Show more hours" title="Show more hours" aria-disabled={zoom === 0} onClick={() => setZoom(Math.max(0, zoom - 1))}><Icon name="out" /></button>
          <button type="button" className="tool" aria-label="Show fewer hours, but larger" title="Show fewer hours, but larger" aria-disabled={zoom === closer.length - 1} onClick={() => setZoom(Math.min(closer.length - 1, zoom + 1))}><Icon name="in" /></button>
        </div>
      </header>
      {error && <Trouble what="The plan" isOld={draft !== null} error={error} onRetry={plan.reload} />}
      <PlanLine truck={truck} items={items} now={now} zoom={zoom} />
      <ol className="plan-steps" aria-label="The steps of the plan" aria-busy={isBusy}>
        <li className="plan-now"><span className="plan-n"><Icon name="trucks" /></span><p><b>{truckState(truck, now, names)}</b>{truck.trip && <span>Arrives {clock(truck.trip.arrivesAt)}</span>}</p></li>
        {booked.map((s, i) => <Booked key={s.step ?? s.freightId} truck={truck} step={s} n={i + 1} onCancelled={onCancelled} />)}
        {items.map((item, i) => <Step key={item.key} truck={truck} speed={speed} item={item} n={booked.length + i + 1} count={items.length} hasTrip={hasTrip} plan={plan} at={i} />)}
      </ol>
      {wasBooked && items.length === 0 && <p className="plan-done" role="status"><Icon name="done" />All of it is booked. {truck.name} goes on by itself.</p>}
      {draft && items.length === 0 && !draft.why && !wasBooked && <p className="plan-empty">{booked.length ? 'Nothing more is planned yet.' : 'Nothing is planned yet.'} Choose a load, or let {truck.name} drive or rest.</p>}
      {draft?.why && <p className="notice">{sentence(draft.why)}</p>}
      {!draft && !error && <p className="hint" role="status">Looking at the plan…</p>}
      {draft && !draft.why && <AddStep truck={truck} cities={cities} homeCity={homeCity} from={end} after={endsAt} endsWithTrip={items.length > 0 && items.at(-1)!.step.kind !== 'rest'} onAdd={plan.add} />}
      {(note !== null || items.length > 0) && (
        <footer className="plan-sum">
          {draft && items.length > 0 && (
            <dl className="plan-total" aria-label="The whole draft">
              <div><dt>Empty</dt><dd>{kilometres(draft.sum.emptyMeters)}</dd></div>
              <div><dt>Customers pay</dt><dd>{money(draft.sum.income)}</dd></div>
              <div><dt>Costs</dt><dd>{money(draft.sum.costs)}</dd></div>
              {draft.sum.late > 0 && <div><dt>Late</dt><dd className="is-bad">{plural(draft.sum.late, 'load')}</dd></div>}
              {draft.sum.endsAt !== null && <div><dt>Done</dt><dd>{clock(draft.sum.endsAt)}</dd></div>}
            </dl>
          )}
          <div className="plan-foot">
            {(note || stuck.length > 0) && (
              <div className="notice plan-note">
                <p role="alert">{note ?? stuckText(stuck)}</p>
                {stuck.length > 0 && <button type="button" className="action" aria-disabled={isBusy || isBooking} onClick={() => { if (!isBusy && !isBooking) clean(); }}>{stuck.length === 1 ? 'Take it out' : `Take ${stuck.length} steps out`}</button>}
              </div>
            )}
            <p className="sr-only" role="status">{wasCleaned > 0 && stuck.length === 0 && !note && items.length > 0 && `${plural(wasCleaned, 'step')} taken out.`}</p>
            {items.length > 0 && <div className="plan-bar">
              {draft && <p className="plan-left"><span>Left for you</span> <b className={draft.sum.profit < 0 ? 'is-bad' : undefined}>{money(draft.sum.profit)}</b></p>}
              <button ref={bookButton} type="button" className="action" aria-disabled={!canBook} onClick={() => { if (canBook) void plan.book().then(setBooked); }}>{isBooking ? 'One moment…' : isBusy ? 'Working it out…' : 'Book it all'}</button>
              <button type="button" className="plain" onClick={() => { toPanel(); plan.clear(); }}>Clear the draft</button>
            </div>}
          </div>
        </footer>
      )}
    </section>
  );
}

/** One line of the list: the number, what it is, when, and the money. */
function Line({ n, look, what, details, when, spare, isLate, left, isLoss, more, children, below }: { n: number; look: string; what: string; details: ReactNode; when: string | null; spare: string | null; isLate: boolean; left: string | null; isLoss: boolean; more: string | null; children?: ReactNode; below?: ReactNode }) {
  return (
    <li className={look}>
      <span className="plan-n"><span className="sr-only">Step </span>{n}</span>
      <div className="plan-what"><b>{what}</b>{details}</div>
      <div className="plan-when">{when && <b>{when}</b>}{spare && <span className={isLate ? 'is-bad' : undefined}>{isLate && <Icon name="warning" />}{spare}</span>}</div>
      <div className="plan-money">{left && <b className={isLoss ? 'is-bad' : undefined}>{left}</b>}{more && <span>{more}</span>}</div>
      <div className="plan-tools">{children}</div>
      {below && <div className="plan-below">{below}</div>}
    </li>
  );
}

const emptyText = (meters: number) => (meters > 0 ? `${kilometres(meters)} empty` : null);

/** A step that is booked. It can be given back, and a rest before it can have another end. */
function Booked({ truck, step: s, n, onCancelled }: { truck: Truck; step: Planned; n: number; onCancelled: Props['onCancelled'] }) {
  const names = useNames();
  const [isOpen, setOpen] = useState(false);
  const { from, to } = tripEnds(names, s);
  const isLate = s.time !== null && s.time !== undefined && s.time.spareMs < 0;
  const reason = s.time && reasonText(s.time);
  return (
    <Line n={n} look={isLate ? 'is-booked is-late' : 'is-booked'} what={s.kind === 'drive' ? `Empty to ${to.name}` : `${from.name} to ${to.name}`}
      details={<>
        <span><em>Booked</em>{s.cargo !== null && ` ${goodsText(s.cargo, s.tonnes ?? 0)}. ${dueText(s.dueAt)}`}</span>
        {s.restsUntil !== null && <span>Rests before it, until {clock(s.restsUntil)}</span>}
        {s.kind === 'load' && emptyMeters(s.legs) > 0 && <span>{emptyText(emptyMeters(s.legs))}</span>}
        {reason && <span className="is-bad">{reason}</span>}
      </>}
      when={spanText(s.departsAt, s.arrivesAt)} spare={s.time ? spareText(s.time) : null} isLate={isLate} left={leftText(s.kind, s.profit)} isLoss={s.profit < 0 && s.kind === 'load'}
      more={s.kind === 'load' ? `pays ${money(s.income)}, fuel ${money(s.costs.fuel)}` : `${emptyText(s.meters)}, fuel ${money(s.costs.fuel)}`}
      below={isOpen && <><RestBefore truck={truck} step={s} canAdd /><CancelStep truck={truck} step={s} onCancelled={onCancelled} /></>}>
      <button type="button" className="plain" aria-expanded={isOpen} aria-label={`Change step ${n}`} onClick={() => setOpen(!isOpen)}>Change</button>
    </Line>
  );
}

function Step({ truck, speed, item: { key, step, view }, n, at, count, hasTrip, plan }: { truck: Truck; speed: number; item: Item; n: number; at: number; count: number; hasTrip: boolean; plan: Plan }) {
  const names = useNames();
  const [isOpen, setOpen] = useState(false);
  const { isBusy } = plan;
  const shown = view ?? step;
  const title = stepTitle(shown, names);
  const quote = view?.plan ?? null;
  const [isFirst, isLast] = [at === 0, at === count - 1];
  const isLate = view?.time != null && view.time.spareMs < 0;
  const reason = view?.time && reasonText(view.time);
  const isBad = isStuck({ view });
  const empty = quote && step.kind === 'load' ? emptyText(emptyMeters(quote.legs)) : null;
  const canChoose = step.kind === 'rest' || (quote !== null && hasOptions(quote));
  return (
    <Line n={n} look={['is-draft', isBad && 'is-wrong', isLate && 'is-late', isBusy && 'is-old'].filter(Boolean).join(' ')} what={title}
      details={<>
        {shown.kind === 'load' && shown.load && <span>{goodsText(shown.load.cargo, shown.load.tonnes)}. {dueText(shown.load.dueAt)}</span>}
        {empty && <span>First {empty}</span>}
        {step.kind === 'rest' && isLast && <span>{lastRestText(truck, hasTrip)}</span>}
        {view?.why && <span className="is-bad">{view.state === 'gone' ? 'This load is gone. Somebody else has it, or the offer ran out.' : sentence(view.why)}</span>}
        {reason && <span className="is-bad">{reason}</span>}
        {step.kind === 'load' && view?.state === 'impossible' && <FetchTrailer step={shown.kind === 'load' ? { ...step, load: shown.load } : step} onChange={(s) => plan.replace(key, s)} />}
      </>}
      when={quote ? spanText(quote.departsAt, quote.arrivesAt) : null} spare={view?.time ? spareText(view.time) : view ? null : 'Working it out…'} isLate={isLate}
      left={quote && step.kind !== 'rest' ? leftText(step.kind, quote.profit) : null} isLoss={quote !== null && quote.profit < 0 && step.kind === 'load'}
      more={quote ? (step.kind === 'load' ? `pays ${money(quote.income)}, fuel ${money(quote.costs.fuel)}` : `${emptyText(quote.meters)}, fuel ${money(quote.costs.fuel)}`) : null}
      below={isOpen && canChoose && (step.kind === 'rest' ? <WhenField label="Rest until" value={step.until} onChange={(until) => plan.replace(key, { kind: 'rest', until })} />
        : quote && <StepOptions truck={truck} step={step} quote={quote} speed={speed} isBusy={isBusy} onChange={(s) => plan.replace(key, s)} />)}>
      {canChoose && <button type="button" className="plain" aria-expanded={isOpen} aria-label={`${step.kind === 'rest' ? 'Change the end of the rest' : 'Fuel and service'}, step ${n}`} onClick={() => setOpen(!isOpen)}>{step.kind === 'rest' ? 'Change' : 'More'}</button>}
      <button type="button" className="tool" aria-label={`Move step ${n} up: ${title}`} title="Earlier" aria-disabled={isFirst} onClick={() => { if (!isFirst) plan.move(key, at - 1); }}><Icon name="up" /></button>
      <button type="button" className="tool" aria-label={`Move step ${n} down: ${title}`} title="Later" aria-disabled={isLast} onClick={() => { if (!isLast) plan.move(key, at + 1); }}><Icon name="down" /></button>
      <button type="button" className="tool" aria-label={`Take step ${n} out: ${title}`} title="Take it out" onClick={() => plan.remove(key)}><Icon name="close" /></button>
    </Line>
  );
}

/** Everything that is no load: an empty drive, a rest, and the way home for the night. */
function AddStep({ truck, cities, homeCity, from, after, endsWithTrip, onAdd }: { truck: Truck; cities: readonly City[]; homeCity: string; from: string | null; after: number; /** A rest would come right after a trip of the draft. */ endsWithTrip: boolean; onAdd: (steps: DraftStep[]) => void }) {
  const names = useNames();
  const { places } = usePostcards();
  const morning = nextAt(7, after);
  const isHome = from === homeCity;
  // At the end of a plan, a rest only holds back a dispatcher. Any other truck stays at home by itself.
  const rest: DraftStep[] = truck.own?.isPlanned ? [{ kind: 'rest', until: morning }] : [];
  const steps = isHome ? (endsWithTrip ? rest : []) : [{ kind: 'drive' as const, to: homeCity }, ...rest];
  return (
    <div className="plan-add" role="group" aria-label="Add a step that is no load">
      <label>Drive empty to{' '}
        <select value="" onChange={(e) => { if (e.target.value) onAdd([{ kind: 'drive', to: e.target.value }]); }}>
          <option value="">choose a city</option>
          {cities.filter((c) => !isNotOpen(c) && c.id !== from).toSorted((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          {truck.type === 'van' && places.length > 0 && <optgroup label="Special places">{places.filter((p) => p.city === from).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        </select>
      </label>
      <button type="button" className="plain" onClick={() => onAdd([{ kind: 'rest', until: after + 2 * hour }])}>Add a rest</button>
      {steps.length > 0 && <button type="button" className="plain" onClick={() => onAdd(steps)}>{isHome ? 'Stay in' : 'Home to'} {names.city(homeCity)}{rest.length > 0 && ` until ${clock(morning)}`}</button>}
    </div>
  );
}
