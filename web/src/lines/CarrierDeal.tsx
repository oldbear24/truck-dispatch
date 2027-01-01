import { type FormEvent, useId, useState } from 'react';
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
import type { Lines } from './api';
import { CarrierShow } from './CarrierShow';
import { type CarrierHow, getCarrier, type OfferedCarrier } from './dealerApi';
import { aboutCarrier, adviceText, besideOwn, carrierFacts, dueFor, halfRule, halfText, halfTitle, numbersOf } from './dealerWords';
import './lines.css';
import { kindOf, nameOf } from './words';

/** A new one, as it comes from the factory. */
const lookOf = ({ type, id, usual }: OfferedCarrier): CarrierLook => ({ ...plainLook[type], model: modelIn(type, id), main: usual.main, second: usual.second, scheme: usual.scheme, extras: usual.extras, name: '', company: '', registration: '' });

/** The trains, planes and boats in the list of the dealer, below the trucks and as they stand there. */
export function CarrierModels({ models, chosen, balance }: { models: readonly OfferedCarrier[]; chosen: string | undefined; balance: number | null }) {
  return (['train', 'plane', 'boat'] as const).filter((kind) => models.some((m) => m.type === kind)).map((kind) => (
    <section key={kind} className="models" aria-label={`${kindOf[kind].name}s`}>
      <h3>{kindOf[kind].name}s</h3>
      <ul>
        {models.filter((m) => m.type === kind).toSorted((a, b) => a.price - b.price).map((m) => {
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
  model: OfferedCarrier;
  all: readonly OfferedCarrier[];
  lines: Lines;
  /** The names of all own vehicles. */
  taken: readonly string[];
  balance: number | null;
  speed: number;
  onNew: (made: { id: number; name: string; stop: string }, model: OfferedCarrier, how: CarrierHow) => void;
}

/** One model with everything about it, and the way to get it. It is the page of a truck at the dealer, with other numbers. */
export function CarrierDeal({ model, all, lines, taken, balance, speed, onNew }: DealProps) {
  const names = useNames();
  const line = lines.lines.find((l) => l.id === model.line);
  const { id, lease, half, advice, price, type } = model;
  const { low } = kindOf[type];
  // Proposed as soon as the company is known. After that nothing changes under the player's hand.
  const [wish, setHow] = useState<CarrierHow | null>(null);
  const how = wish ?? (missing(price, balance) === 0 ? 'buy' : lease ? 'lease' : half ? 'half' : 'buy');
  if (wish === null && balance !== null) setHow(how);
  const own = [...taken, ...lines.lines.flatMap((l) => l.carriers.flatMap((c) => c.name ?? []))];
  const [name, setName] = useState(() => nextName(own));
  const stops = line?.stops.filter((s) => model.stops.includes(s.id)) ?? [];
  const [wished, setStop] = useState<string | undefined>(undefined);
  const stop = wished ?? stops[0]?.id;
  const { run, isBusy, failure, clear } = useDecision('dealer');
  const field = useId();
  const due = dueFor(model, how);
  const lacks = missing(due, balance);
  const first = line?.carriers[0];
  const next = line && first && besideOwn(model, all.find((m) => m.id === first.model), nameOf(line.kind, first));
  // After a lost answer it may be paid already. The same key finds that out, and the bank says nothing about it.
  const isUnclear = failure?.isUnclear ?? false;
  const canAgree = stop !== undefined && (isUnclear || (balance !== null && lacks === 0));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canAgree) return;
    const order = { model: id, how, name: name.trim(), stop, price: due };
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
            {line && <><dt>Line</dt><dd>{names.city(line.stops[0].city)} to {names.city(line.stops[1].city)}</dd></>}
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
            {stops.map((s) => <label key={s.id}><input type="radio" name={`${field}-stop`} className="sr-only" checked={s.id === stop} onChange={() => { setStop(s.id); clear(); }} /><b>{names.city(s.city)}</b><span>{s.name}</span></label>)}
          </fieldset>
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
