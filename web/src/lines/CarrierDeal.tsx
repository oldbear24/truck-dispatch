import { type FormEvent, Fragment, useId, useState } from 'react';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { money } from '../format';
import { CarrierPicture, type CarrierLook, plainLook } from '../garage';
import { modelIn } from '../garage/carriers/look';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Bill, missing } from '../shop/Bill';
import { longestName, nextName } from '../shop/vehicle';
import { Ways } from '../shop/Ways';
import type { ClosedLine, Lines } from './api';
import { CarrierShow } from './CarrierShow';
import { type CarrierHow, getCarrier, type OfferedCarrier } from './dealerApi';
import { aboutCarrier, adviceText, besideOwn, byModel, carrierFacts, dearText, dueFor, halfRule, halfText, halfTitle, numbersOf } from './dealerWords';
import { Gauge } from './Gauge';
import './lines.css';
import { closedText, kindOf, laneOf, nameOf } from './words';

/** A new one, as it comes from the factory. */
const lookOf = ({ type, id, usual }: OfferedCarrier): CarrierLook => ({ ...plainLook[type], model: modelIn(type, id), main: usual.main, second: usual.second, scheme: usual.scheme, extras: usual.extras, name: '', company: '', registration: '' });

/** Lines where nothing goes yet, because a country is closed. They say so, and nobody can buy anything there. */
export function ClosedLines({ lines }: { lines: readonly ClosedLine[] | undefined }) {
  const names = useNames();
  return lines?.map((l) => (
    <section key={l.id} className="models closed-line" aria-label={`${kindOf[l.kind]?.name ?? 'Line'}s`}>
      <h3>{kindOf[l.kind]?.name ?? 'Line'}s</h3>
      <p className="hint">{closedText(l, names)}</p>
    </section>
  ));
}

/** The trains, planes, boats and ships in the list of the dealer, below the trucks and as they stand there. */
export function CarrierModels({ models, chosen, balance }: { models: readonly OfferedCarrier[]; chosen: string | undefined; balance: number | null }) {
  return (Object.keys(kindOf) as (keyof typeof kindOf)[]).filter((kind) => models.some((m) => m.type === kind)).map((kind) => (
    <section key={kind} className="models" aria-label={`${kindOf[kind].name}s`}>
      <h3>{kindOf[kind].name}s</h3>
      <ul>
        {byModel(models).map(([m]) => m!).filter((m) => m.type === kind).toSorted((a, b) => a.price - b.price).map((m) => {
          const isInReach = missing(m.price, balance) === 0 || (m.lease !== null && missing(dueFor(m, 'lease'), balance) === 0) || (!!m.half && missing(m.half.now, balance) === 0);
          return (
            <li key={m.id}>
              <Link to={{ panel: 'trucks', isDealer: true, model: m.id }} data-choice={`model-${m.id}`} aria-current={m.id === chosen || undefined}>
                <CarrierPicture carrier={lookOf(m)} width={104} height={66} alt="" />
                <span className="called">{m.name}</span>
                <span className="price">{money(m.price)}</span>
                <span className="hint">{m.lease ? `Or lease it, with ${money(dueFor(m, 'lease'))} now` : m.half ? `Or pay half, ${money(m.half.now)} now` : 'Only to buy'}</span>
                {!isInReach && <span className="hint">Not enough money yet</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}

interface DealProps {
  /** This model on each line where it can go. */
  models: readonly OfferedCarrier[];
  all: readonly OfferedCarrier[];
  lines: Lines;
  /** The names of all own vehicles. */
  taken: readonly string[];
  balance: number | null;
  speed: number;
  onNew: (made: { id: number; name: string; stop: string }, model: OfferedCarrier, how: CarrierHow) => void;
}

/** One model with everything about it, and the way to get it. It is the page of a truck at the dealer, with other numbers. */
export function CarrierDeal({ models, all, lines, taken, balance, speed, onNew }: DealProps) {
  const names = useNames();
  const [wished, setPlace] = useState<{ line: string; stop: string } | undefined>(undefined);
  // The place where it shall stand says on which line it goes. First those lines on which the company has something.
  const places = models.flatMap((m) => lines.lines.filter((l) => l.id === m.line).map((l) => ({ line: l, model: m, stops: l.stops.filter((s) => m.stops.includes(s.id)) })))
    .sort((a, b) => Number(b.line.carriers.length > 0) - Number(a.line.carriers.length > 0));
  const place = places.find((p) => p.line.id === wished?.line) ?? places[0];
  const model = place?.model ?? models[0]!;
  const line = place?.line;
  const { id, lease, half, advice, price, type } = model;
  const { low } = kindOf[type];
  // Proposed as soon as the company is known. After that nothing changes under the player's hand.
  const [wish, setHow] = useState<CarrierHow | null>(null);
  const how = wish ?? (missing(price, balance) === 0 ? 'buy' : lease ? 'lease' : half ? 'half' : 'buy');
  if (wish === null && balance !== null) setHow(how);
  const own = [...taken, ...lines.lines.flatMap((l) => l.carriers.flatMap((c) => c.name ?? []))];
  const [name, setName] = useState(() => nextName(own));
  const stop = place?.stops.find((s) => s.id === wished?.stop)?.id ?? place?.stops[0]?.id;
  const { run, isBusy, failure, clear } = useDecision('dealer');
  const field = useId();
  const due = dueFor(model, how);
  const lacks = missing(due, balance);
  const first = line?.carriers[0];
  const next = line && first && besideOwn(model, all.find((m) => m.id === first.model), nameOf(line.kind, first));
  // After a lost answer it may be paid already. The same key finds that out, and the bank says nothing about it.
  const isUnclear = failure?.isUnclear ?? false;
  const canAgree = stop !== undefined && line !== undefined && (isUnclear || (balance !== null && lacks === 0));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canAgree) return;
    const order = { model: id, how, name: name.trim(), stop, line: line.id, price: due };
    const made = await run(order, (key) => getCarrier(order, key));
    if (made) onNew({ id: made.id, name: order.name, stop }, model, how);
  };
  return (
    <form className="deal" onSubmit={submit}>
      <div className="scroll plan">
        <div className="plan-head">
          <h2>{model.name} <small>New {low}</small></h2>
          <p className="about-model">{aboutCarrier(model)}</p>
        </div>
        <div className="plan-side"><CarrierShow look={lookOf(model)} /></div>
        <div className="plan-facts">
          <dl className="load">
            {line && <><dt>Line</dt><dd>{laneOf(line, names)}</dd></>}
            {numbersOf(model).map((n) => <div key={n.name} className="pair"><dt>{n.name}</dt><dd>{n.text}</dd></div>)}
          </dl>
          <ul className="pros">
            {next && <li className="is-own"><Icon name={kindOf[type].icon} />{next}</li>}
            {carrierFacts(model, all).map(({ isGood, text }) => <li key={text} className={isGood ? 'is-good' : undefined}><Icon name={isGood ? 'done' : 'out'} />{text}</li>)}
          </ul>
          <Ways offer={model} what="vehicle" how={how} speed={speed} isBusy={isBusy} onChoose={(h) => { setHow(h); clear(); }}>
            {half && (
              <label>
                <input type="radio" name="how" checked={how === 'half'} onChange={() => { setHow('half'); clear(); }} />
                <span><b>{halfTitle(half)}</b>{halfText(half, speed)}</span>
              </label>
            )}
          </Ways>
          {how === 'half' && half && <p className="hint">{halfRule(half, speed, low)}</p>}
          {advice && how === 'buy' && <p className="dealer-word" role="note"><b>A word from the dealer</b>{adviceText(advice, low)}</p>}
          <fieldset className="stop-choice" disabled={isBusy}>
            <legend>Where shall it stand?</legend>
            {places.map((p) => (
              <Fragment key={p.line.id}>
                {places.length > 1 && <p className="stop-line">{laneOf(p.line, names)}</p>}
                {p.stops.map((s) => <label key={s.id}><input type="radio" name={`${field}-stop`} className="sr-only" checked={p === place && s.id === stop} onChange={() => { setPlace({ line: p.line.id, stop: s.id }); clear(); }} /><b>{names.city(s.city)}</b><span>{s.name}</span></label>)}
              </Fragment>
            ))}
          </fieldset>
          {line && <Gauge line={line} />}
          <div aria-live="polite">{model.dear && <p className="dealer-word"><b>Not the best {low} for this line</b>{dearText(model.dear, low)}</p>}</div>
          <div className="fields">
            <label htmlFor={field}>Its name</label>
            <div className="with-button">
              <input id={field} value={name} maxLength={longestName} autoComplete="off" disabled={isBusy} onChange={(e) => { setName(e.target.value); clear(); }} />
              <button type="button" className="plain" disabled={isBusy} onClick={() => { setName(nextName(own, name)); clear(); }}>Another idea</button>
            </div>
          </div>
          <p className="hint">You can choose its colours as soon as it is there. Hired people drive it by themselves, so it needs no driver from you.</p>
        </div>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {!isUnclear && lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.{how === 'buy' && (lease && missing(dueFor(model, 'lease'), balance) === 0 ? ' But you have enough to lease it.' : half && missing(half.now, balance) === 0 && ' But you have enough to pay half now.')}</p>}
        <div className="result">
          {isUnclear ? <p><span>It is paid only once</span>{money(due)}</p> : <Bill what={how === 'buy' ? 'Price' : how === 'half' ? 'Half of the price' : 'Deposit and first payment'} price={due} balance={balance} />}
          <button type="submit" className="action" aria-disabled={isBusy || !canAgree}>{isBusy ? 'One moment…' : isUnclear ? 'Try again' : `${how === 'lease' ? 'Lease' : 'Buy'} ${name.trim() || 'it'}`}</button>
        </div>
      </div>
    </form>
  );
}
