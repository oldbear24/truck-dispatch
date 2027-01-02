import { Fragment, useId, useState } from 'react';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { money, plural, roundChange } from '../format';
import { CarrierPicture, type CarrierLook, plainLook } from '../garage';
import type { Text } from '../happenings';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { amount as exact, Bill, missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import type { Line, OwnWagons } from './api';
import { CarrierShow } from './CarrierShow';
import './lines.css';
import { useLines, reloadLines } from './useLines';
import { laneOf, stopName } from './words';
import { buyWagons, quoteWagons, sellWagons } from './wagonApi';
import { aboutWagon, ownOf, paysText, someWagons, tooManyText, wagonName, wagonSample } from './wagonWords';

const lookOf = (kind: OwnWagons['kind']): CarrierLook => ({ ...plainLook.train, name: '', company: '', wagon: { kind, load: wagonSample[kind] ?? null } });
/** In the address of the dealer: /trucks/dealer/wagon-open */
const modelOf = (kind: OwnWagons['kind']) => `wagon-${kind}`;
/** The kinds that the page can show. */
const knownOf = ({ wagons }: Pick<Line, 'wagons'>): OwnWagons[] => wagons?.filter((w) => w.kind in aboutWagon) ?? [];

/** The kind of wagon that the address asks for, on each line of the trains. Undefined with an older server, and for everything else. */
export function useWagon(model: string | undefined): readonly WagonsHere[] | undefined {
  const all = (useLines()?.lines ?? []).flatMap((line) => knownOf(line).filter((w) => modelOf(w.kind) === model).map((wagons) => ({ line, wagons })));
  return all.length ? all : undefined;
}
/** One kind of wagons on one line. They stay on it. */
interface WagonsHere { line: Line; wagons: OwnWagons }
/** All kinds, each with its lines. Those lines come first on which the company has a train. */
function kindsOn(lines: readonly Line[]): WagonsHere[][] {
  const all = lines.toSorted((a, b) => Number(b.carriers.length > 0) - Number(a.carriers.length > 0)).flatMap((line) => knownOf(line).map((wagons) => ({ line, wagons })));
  return [...new Set(all.map((w) => w.wagons.kind))].map((kind) => all.filter((w) => w.wagons.kind === kind));
}
const ownIn = (all: readonly WagonsHere[]): number => all.reduce((sum, w) => sum + ownOf(w.wagons), 0);

/** The wagons in the list of the dealer, for somebody who has a train. */
export function WagonModels({ chosen, balance }: { chosen: string | undefined; balance: number | null }) {
  const lines = useLines()?.lines.filter((l) => l.wagons) ?? [];
  const kinds = kindsOn(lines);
  if (!lines.some((l) => l.carriers.length) && !kinds.some((k) => ownIn(k))) return null;
  return (
    <section className="models" aria-label="Wagons">
      <h3>Wagons</h3>
      <p className="hint">The right wagons come with every trip, and their rent is in the price. Own ones save that rent, and nobody has to have one.</p>
      <ul>
        {kinds.map((all) => { const w = all[0]!.wagons; const own = ownIn(all); return (
          <li key={w.kind}>
            <Link to={{ panel: 'trucks', isDealer: true, model: modelOf(w.kind) }} data-choice={`model-${modelOf(w.kind)}`} aria-current={modelOf(w.kind) === chosen || undefined}>
              <CarrierPicture carrier={lookOf(w.kind)} width={104} height={66} alt="" />
              <span className="called">{wagonName[w.kind]}</span>
              <span className="price">{money(w.price)}</span>
              <span className="hint">{own > 0 ? `You have ${own}` : 'Only to buy'}</span>
              {missing(w.price, balance) > 0 && <span className="hint">Not enough money yet</span>}
            </Link>
          </li>
        ); })}
      </ul>
    </section>
  );
}

/** Own wagons in the list of vehicles, as the trailers are. */
export function WagonList() {
  const own = kindsOn(useLines()?.lines ?? []).filter((all) => ownIn(all) > 0);
  if (!own.length) return null;
  return (
    <details className="trailer-list" open>
      <summary>Wagons <small>{own.reduce((sum, all) => sum + ownIn(all), 0)}</small></summary>
      <ul className="fleet">
        {own.map((all) => { const { kind } = all[0]!.wagons; return (
          <li key={kind}>
            <Link to={{ panel: 'trucks', isDealer: true, model: modelOf(kind) }} data-choice={`wagon-${kind}`}>
              <CarrierPicture carrier={lookOf(kind)} width={64} height={42} alt="" />
              <span className="called">{someWagons(ownIn(all), kind)}</span>
              <span className="state">{whereAll(all)}</span>
            </Link>
          </li>
        ); })}
      </ul>
    </details>
  );
}
const whereText = (line: Line, { here, away }: OwnWagons): string =>
  [...line.stops.flatMap((s) => (here[s.id] ? [`${here[s.id]} at ${s.name}`] : [])), ...(away ? [`${away} with a train`] : [])].join(', ');

const whereAll = (all: readonly WagonsHere[]): string => all.map(({ line, wagons }) => whereText(line, wagons)).filter(Boolean).join(', ');

/** How many, as for loads. */
function Count({ value, most, label, onChange }: { value: number; most: number; label: string; onChange: (n: number) => void }) {
  const set = (n: number) => { const next = Math.max(1, Math.min(most, n)); if (next !== value) onChange(next); };
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="tool" aria-label="One less" aria-disabled={value <= 1} onClick={() => set(value - 1)}><Icon name="out" /></button>
      <output><b>{value}</b></output>
      <button type="button" className="tool" aria-label="One more" aria-disabled={value >= most} onClick={() => set(value + 1)}><Icon name="in" /></button>
      <button type="button" className="plain" aria-label="Five more" aria-disabled={value >= most} onClick={() => set(value + 5)}>+5</button>
    </div>
  );
}

interface Props extends WagonsHere { balance: number | null; onSay: (text: Text) => void }

/** What a kind of wagon is good for, how many the company has, and the way to get some. It is the page of a trailer at the dealer. */
export function WagonDeal({ all, balance, onSay }: Pick<Props, 'balance' | 'onSay'> & { /** This kind on each line of the trains, at least one. */ all: readonly WagonsHere[] }) {
  const names = useNames();
  const [count, setCount] = useState(1);
  const [places] = useState(() => all.toSorted((a, b) => Number(b.line.carriers.length > 0) - Number(a.line.carriers.length > 0)).map((w) => w.line.id));
  const sorted = all.toSorted((a, b) => places.indexOf(a.line.id) - places.indexOf(b.line.id));
  // The place where they shall stand says on which line they go. Two lines can share it.
  const [[on, stop], setPlace] = useState<readonly [line: string, stop: string]>(() => [sorted[0]!.line.id, sorted[0]!.line.stops[0].id]);
  const { line, wagons: w } = sorted.find((x) => x.line.id === on) ?? sorted[0]!;
  const { run, isBusy, failure, clear } = useDecision('dealer-wagons');
  const field = useId();
  const own = ownIn(all);
  const n = Math.min(count, Math.max(1, w.most));
  const price = w.price * n;
  const lacks = missing(price, balance);
  // After a lost answer it may be paid already. The same key finds that out.
  const isUnclear = failure?.isUnclear ?? false;
  const canAgree = isUnclear || (w.most > 0 && balance !== null && lacks === 0);
  const tooMany = tooManyText(ownOf(w) + n, w);
  const buy = async () => {
    if (!canAgree || isBusy) return;
    const wish = { kind: w.kind, stop, count: n };
    if (await run([wish, price], (key) => buyWagons(line.id, wish, price, key)) === undefined) return;
    setCount(1);
    onSay({ truck: -900, title: `${someWagons(n, w.kind)} more`, detail: n === 1 ? `It stands at ${stopName(line, stop)}, and goes along by itself when a load needs it.` : `They stand at ${stopName(line, stop)}, and go along by themselves when a load needs them.` });
    void reloadLines();
  };
  return (
    // Not a form, because the dialog for selling is one, and a form inside of a form does nothing
    <div className="deal">
      <div className="scroll plan">
        <div className="plan-head">
          <h2>{wagonName[w.kind]} <small>New wagon</small></h2>
          <p className="about-model">{aboutWagon[w.kind]}</p>
        </div>
        <div className="plan-side"><CarrierShow look={lookOf(w.kind)} /></div>
        <div className="plan-facts">
          <ul className="pros">
            <li className="is-good"><Icon name="done" />{paysText(w, money)}</li>
            <li className="is-good"><Icon name="done" />It goes along by itself when a load needs it, stands at the other end then, and comes back with the next one.</li>
            <li><Icon name="out" />Nobody needs one. Without own ones, each trip rents what it needs.</li>
            {own > 0 && <li className="is-own"><Icon name="done" />You have {someWagons(own, w.kind)}: {whereAll(sorted)}.</li>}
          </ul>
          {w.most === 0 ? <p className="hint">There is no room for more wagons of your own on this line.</p> : (
            <>
              <h3>How many?</h3>
              <Count value={n} most={w.most} label={`${wagonName[w.kind]}s`} onChange={(c) => { setCount(c); clear(); }} />
              {tooMany && <p className="hint" role="status">{tooMany}</p>}
            </>
          )}
          {(w.most > 0 || sorted.length > 1) && (
            <fieldset className="stop-choice" disabled={isBusy}>
              <legend>Where shall {n === 1 ? 'it' : 'they'} stand?</legend>
              {sorted.map((x) => (
                <Fragment key={x.line.id}>
                  {sorted.length > 1 && <p className="stop-line">{laneOf(x.line, names)}</p>}
                  {x.line.stops.map((s) => <label key={s.id}><input type="radio" name={`${field}-stop`} className="sr-only" checked={x.line.id === line.id && s.id === stop} onChange={() => { setPlace([x.line.id, s.id]); clear(); }} /><b>{names.city(s.city)}</b><span>{s.name}</span></label>)}
                </Fragment>
              ))}
            </fieldset>
          )}
          {sorted.map((x) => <SellWagons key={x.line.id} {...x} lane={sorted.length > 1 ? laneOf(x.line, names) : undefined} balance={balance} onSay={onSay} />)}
        </div>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {!isUnclear && w.most > 0 && lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
        <div className="result">
          {isUnclear ? <p><span>It is paid only once</span>{money(price)}</p> : <Bill what="Price" price={price} balance={balance} />}
          <button type="button" className="action" aria-disabled={isBusy || !canAgree} onClick={() => void buy()}>{isBusy ? 'One moment…' : isUnclear ? 'Try again' : `Buy ${someWagons(n, w.kind)}`}</button>
        </div>
      </div>
    </div>
  );
}

/** Selling those that stand free. One that is on a trip has to come back first. */
function SellWagons({ line, wagons: w, lane, balance, onSay }: Props & { /** Its two cities, if there are more lines. */ lane: string | undefined }) {
  const [from, setFrom] = useState<string | null>(null);
  const [count, setCount] = useState(1);
  const { run, isBusy, failure, clear } = useDecision('sell-wagons');
  const free = line.stops.filter((s) => (w.here[s.id] ?? 0) > 0);
  const most = from === null ? 0 : w.here[from] ?? 0;
  const n = Math.max(1, Math.min(count, most));
  const { data: quote, error } = useLoaded(async () => (from === null || !most ? null : { n, from, ...await quoteWagons(line.id, { kind: w.kind, stop: from, count: n }) }), `${from} ${n} ${most}`);
  const price = quote && quote.n === n && quote.from === from ? quote.price : null;
  if (!ownOf(w)) return null;
  const sell = async () => {
    if (from === null || price === null) return;
    const wish = { kind: w.kind, stop: from, count: n };
    if (await run([wish, price], (key) => sellWagons(line.id, wish, price, key)) === undefined) return;
    setFrom(null);
    setCount(1);
    onSay({ truck: -900, title: `${someWagons(n, w.kind)} sold`, amount: roundChange(price), detail: `The dealer has taken ${n === 1 ? 'it' : 'them'} away.` });
    void reloadLines();
  };
  return (
    <section className="ownership">
      <h3>Yours{lane && ` from ${lane}`}</h3>
      <dl className="load"><dt>The dealer pays now</dt><dd>{free.length ? `${money(w.worth)} for the next one` : 'nothing, because all are with a train'}</dd></dl>
      {free.length ? <div className="own-ways">{free.map((s) => <button key={s.id} type="button" className="plain" onClick={() => { setFrom(s.id); setCount(1); }}>Sell some at {s.name}</button>)}</div>
        : <p className="hint">You can sell them when they stand at a terminal without a trip.</p>}
      {from !== null && most > 0 && (
        <Confirm title={`Sell wagons at ${stopName(line, from)}?`} submit={price === null ? 'One moment…' : `Sell ${someWagons(n, w.kind)} for ${money(price)}`} isBusy={isBusy} failure={failure} canSubmit={price !== null} onSubmit={sell} onClose={() => { setFrom(null); clear(); }}>
          <p>{plural(most, 'wagon')} of this kind {most === 1 ? 'stands' : 'stand'} there without a trip. How many shall go?</p>
          <Count value={n} most={most} label="How many" onChange={setCount} />
          <p>That is less than they have cost. Your next trips rent what they need again.</p>
          {error && <p className="notice" role="alert">{error.message}</p>}
          <dl className="bill">
            <div><dt>You get</dt><dd>{price === null ? '…' : exact(price)}</dd></div>
            <div><dt>Then in the bank</dt><dd>{balance === null || price === null ? '…' : money(balance + price)}</dd></div>
          </dl>
        </Confirm>
      )}
    </section>
  );
}
