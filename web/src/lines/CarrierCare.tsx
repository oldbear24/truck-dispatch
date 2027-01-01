import { useState } from 'react';
import '../care/care.css';
import { limit, leftText, stateName, stateOf } from '../care/words';
import { StateMark, WearBar } from '../care/Wear';
import { useCityName } from '../cities';
import { said } from '../diary/words';
import { Failed } from '../Failed';
import { duration, money, past } from '../format';
import { CarrierView } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { listText } from '../names';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { Bill, missing } from '../shop/Bill';
import '../shop/shop.css';
import { type Carrier, type CarrierPart, getLineCare, type Line, type LineCare, type LineQuality, type LineWork, setLineCare, workOnCarrier } from './api';
import { effectTexts, partNames, partOf, ruleText, workName } from './careWords';
import { type Colours, firstLook } from './look';
import { reloadLines } from './useLines';
import { kindOf, nameOf, stopName } from './words';

interface Props { line: Line; carrier: Carrier; company: Colours; balance: number | null }

const nothing: LineWork = { items: [], check: false, wash: false };
const qualities: Record<LineQuality, string> = { original: 'Original part', cheap: 'Cheap part' };
const km = (n: number) => `${Math.round(n).toLocaleString('en-GB')} km`;

/** A train, a plane or a boat with its parts: how they are, what a new one costs, and who looks after them. As close to the care of a truck as it can be. */
export function CarrierCare({ line, carrier, company, balance }: Props) {
  const cityName = useCityName();
  const { data: care, error, reload } = useLoaded(() => getLineCare(carrier.id), `${carrier.id} ${carrier.trip?.id} ${JSON.stringify([carrier.parts, carrier.due, carrier.dirt])}`);
  const [part, setPart] = useState<string | null>(null);
  const [work, setWork] = useState<LineWork>(nothing);
  const name = nameOf(line.kind, carrier);
  const chosen = care?.parts.find((p) => p.part === part);
  const condition = Object.fromEntries(care?.parts.map((p) => [p.part, p.percent]) ?? Object.entries(carrier.parts ?? {}));
  const put = (id: string, quality: LineQuality | null) => setWork({ ...work, items: [...work.items.filter((i) => i.part !== id), ...(quality ? [{ part: id, quality }] : [])] });
  return (
    <section className="panel studio care" aria-label={`Care for ${name}`} data-panel="lines" tabIndex={-1}>
      <div className="studio-view">
        <CarrierView look={{ ...firstLook(line, carrier, company, { cityName }), condition, dirt: (carrier.dirt ?? 0) / 100 }} names={partNames(line.kind)} part={part} onSelectPart={setPart} />
        <button type="button" className="plain with-icon way-out" title="Back (Escape)" onClick={() => leave()}><Icon name="back" />{name}</button>
        <p className="care-legend">{(['good', 'soon', 'worn'] as const).map((s) => <span key={s}><StateMark state={s} />{stateName[s]}</span>)}</p>
      </div>
      <section className="details studio-tools" aria-label="Care" tabIndex={-1}>
        <div className="scroll">
          {error && <Trouble what="The condition" isOld={care !== null} error={error} onRetry={reload} />}
          {!care && !error && <p className="hint" role="status">Somebody looks at all the parts…</p>}
          {care && (chosen
            ? <PartSheet key={chosen.part} line={line} chosen={chosen} quality={work.items.find((i) => i.part === chosen.part)?.quality ?? null} onBack={() => setPart(null)} onPut={(q) => { put(chosen.part, q); setPart(null); }} />
            : (
              <>
                <Rule line={line} carrier={carrier} care={care} onDone={reload} />
                <Now line={line} care={care} />
                <section>
                  <h3>The parts</h3>
                  <ul className="part-lines">
                    {care.parts.toSorted((a, b) => a.percent - b.percent).map((p) => <PartLine key={p.part} line={line} care={p} isListed={work.items.some((i) => i.part === p.part)} onChoose={() => setPart(p.part)} />)}
                  </ul>
                  <p className="hint">Above the white line, a part does nothing bad. Worn parts bring emergencies.</p>
                </section>
                <section className="more-work">
                  <label><input type="checkbox" checked={work.check} onChange={() => setWork({ ...work, check: !work.check })} /><span><b>Check, {money(care.check.price)}</b><small>{care.check.kmLeft < 0 ? `It is late by ${km(-care.check.kmLeft)}, and emergencies come more often.` : `The next one is due in ${km(care.check.kmLeft)}.`} One every {km(care.check.every)}.</small></span></label>
                  <label><input type="checkbox" checked={work.wash} onChange={() => setWork({ ...work, wash: !work.wash })} /><span><b>Wash it, {money(care.wash.price)}</b><small>{(carrier.dirt ?? 0) < 10 ? 'It is clean.' : (carrier.dirt ?? 0) < 50 ? 'It is a little dirty.' : 'It is very dirty.'}</small></span></label>
                </section>
                <ServiceBook line={line} care={care} />
              </>
            ))}
        </div>
        {care && !chosen && <Work line={line} carrier={carrier} care={care} work={work} balance={balance} onDone={() => { setWork(nothing); reload(); void reloadLines(); }} />}
      </section>
    </section>
  );
}

/** What the condition does now, and how likely an emergency is. */
function Now({ line, care }: { line: Line; care: LineCare }) {
  const effects = effectTexts(care.effects, line.kind);
  return (
    <section className="care-now">
      <p><b>An emergency comes on {care.chance} of 100 {line.kind === 'plane' ? 'flights' : 'trips'}.</b> {care.parts.every((p) => p.percent >= limit) && care.check.kmLeft >= 0 ? 'Better than that is not possible.' : 'With good parts and a check in time, it would be less.'}</p>
      {effects.length > 0 && <p className="is-bad">{effects.join(' ')}</p>}
    </section>
  );
}

function PartLine({ line, care: { part, percent, kmLeft, quality }, isListed, onChoose }: { line: Line; care: CarrierPart; isListed: boolean; onChoose: () => void }) {
  const state = stateOf(percent);
  return (
    <li>
      <button type="button" className={`part-line is-${state}`} onClick={onChoose}>
        <StateMark state={state} />
        <span className="part-name">{partOf(line.kind, part).name}{quality === 'cheap' && <small> cheap</small>}</span>
        <span className="part-state">{isListed ? <><Icon name="wrench" />On the list</> : <><b>{stateName[state]}</b><small>{leftText(percent, kmLeft)}</small></>}</span>
        <WearBar percent={percent} />
        <span className="sr-only">{Math.round(percent)} percent</span>
      </button>
    </li>
  );
}

/** One part: what it is for, how long it lasts, and what a new one costs. */
function PartSheet({ line, chosen, quality: listed, onBack, onPut }: { line: Line; chosen: CarrierPart; quality: LineQuality | null; onBack: () => void; onPut: (quality: LineQuality | null) => void }) {
  const [quality, setQuality] = useState<LineQuality>(listed ?? 'original');
  const state = stateOf(chosen.percent);
  const { name, does, below } = partOf(line.kind, chosen.part);
  return (
    <section className={`part-sheet is-${state}`}>
      <button type="button" className="quiet" onClick={onBack}><Icon name="back" />All parts</button>
      <header><StateMark state={state} /><h2>{name}</h2><b>{stateName[state]}</b></header>
      <WearBar percent={chosen.percent} />
      <p><b>{Math.round(chosen.percent)}%. {leftText(chosen.percent, chosen.kmLeft)}{state !== 'worn' && ' until it matters'}.</b></p>
      {chosen.quality === 'cheap' && <p>The one in it is a cheap part.</p>}
      <p>{does} {state === 'worn' ? 'Now it means' : 'Too worn, it means'} that {below}, and an emergency comes more easily.</p>
      {chosen.percent >= 100 ? <p className="hint">This one is new.</p> : (
        <>
          <fieldset className="care-ways">
            <legend>A new one</legend>
            {(['original', 'cheap'] as const).map((q) => (
              <label key={q}>
                <input type="radio" name="quality" className="sr-only" checked={quality === q} onChange={() => setQuality(q)} />
                <b>{qualities[q]}</b><span>{money(chosen[q])}</span>
                <small>Lasts about {km(q === 'cheap' ? chosen.cheapKm : chosen.km)}</small>
              </label>
            ))}
          </fieldset>
          <div className="buttons">
            <button type="button" className="action" onClick={() => onPut(quality)}>{listed ? 'Change the list' : 'Put it on the list'}, {money(chosen[quality])}</button>
            {listed && <button type="button" className="plain" onClick={() => onPut(null)}>Take it off the list</button>}
          </div>
          <p className="hint">The work takes {duration(chosen.lasts)}.</p>
        </>
      )}
    </section>
  );
}

const belows = [30, 35, 40, 50, 60];
const limits = [300_000, 600_000, 900_000, 1_500_000, 3_000_000];

/** Who looks after it: a rule after each arrival, or the player. */
function Rule({ line, carrier, care, onDone }: { line: Line; carrier: Carrier; care: LineCare; onDone: () => void }) {
  const { run, isBusy, failure } = useDecision(`line-care-${carrier.id}`);
  const send = async (rule: Partial<Pick<LineCare, 'way' | 'below' | 'upTo'>>) => {
    const wanted = { way: care.way, below: care.below, upTo: care.upTo, ...rule };
    if (await run(wanted, (key) => setLineCare(carrier.id, wanted, key)) !== undefined) onDone();
  };
  const all = (list: readonly number[], own: number) => [...new Set([...list, own])].sort((a, b) => a - b);
  return (
    <details className="care-who">
      <summary>{care.way === 'rules' ? 'By a rule' : 'I decide each repair'}<small>Change</small></summary>
      <fieldset className="care-ways" disabled={isBusy}>
        <legend>Who looks after {nameOf(line.kind, carrier)}?</legend>
        <label><input type="radio" name="care-way" className="sr-only" checked={care.way === 'rules'} onChange={() => void send({ way: 'rules' })} /><b>By a rule</b><small>After each arrival, worn parts are replaced and a check is done when it is due. {ruleText(care)}.</small></label>
        <label><input type="radio" name="care-way" className="sr-only" checked={care.way === 'self'} onChange={() => void send({ way: 'self' })} /><b>I decide each repair</b><small>Parts wear, and nothing is replaced until you say so. You see it early enough.</small></label>
      </fieldset>
      {care.way === 'rules' && (
        <div className="rule-fields">
          <label>New parts below <select value={care.below} disabled={isBusy} onChange={(e) => void send({ below: Number(e.target.value) })}>{all(belows, care.below).map((n) => <option key={n} value={n}>{n}%</option>)}</select></label>
          <label>For at most <select value={care.upTo} disabled={isBusy} onChange={(e) => void send({ upTo: Number(e.target.value) })}>{all(limits, care.upTo).map((n) => <option key={n} value={n}>{money(n)}</option>)}</select> at a time</label>
        </div>
      )}
      <Failed failure={failure} />
    </details>
  );
}

/** What the player has put on the list, and when it can be done. */
function Work({ line, carrier, care, work, balance, onDone }: { line: Line; carrier: Carrier; care: LineCare; work: LineWork; balance: number | null; onDone: () => void }) {
  const { run, isBusy, failure } = useDecision(`line-work-${carrier.id}`);
  const list = work.items.map((i) => ({ ...i, care: care.parts.find((p) => p.part === i.part)! })).filter((i) => i.care);
  const names = [...list.map((i) => partOf(line.kind, i.part).low), ...(work.check ? ['a check'] : []), ...(work.wash ? ['washing'] : [])];
  if (!names.length) return <div className="actions"><p className="hint">{care.canNow ? `Choose a part, here or on the ${kindOf[line.kind].low}.` : care.why ?? 'Work is only possible while it stands at a stop.'}</p></div>;
  // The server works out the same, and refuses another price.
  const price = list.reduce((sum, i) => sum + i.care[i.quality], 0) + (work.check ? care.check.price : 0) + (work.wash ? care.wash.price : 0);
  const lasts = list.reduce((sum, i) => sum + i.care.lasts, 0) + (work.check ? care.check.lasts : 0) + (work.wash ? care.wash.lasts : 0);
  const canDo = care.canNow && missing(price, balance) === 0 && balance !== null;
  const send = async () => {
    if (!canDo || isBusy) return;
    if (await run([work, price], (key) => workOnCarrier(carrier.id, work, price, key)) !== undefined) onDone();
  };
  return (
    <div className="actions">
      <p><b>On the list:</b> {listText(names)}</p>
      <Failed failure={failure} />
      {!care.canNow && <p className="notice">{care.why ?? 'Work is only possible while it stands at a stop.'}</p>}
      {missing(price, balance) > 0 && <p className="notice">There is not enough money in the bank for that.</p>}
      <div className="result">
        <Bill what="Together" price={price} balance={balance} />
        <button type="button" className="action" aria-disabled={!canDo || isBusy} onClick={send}>{isBusy ? 'One moment…' : `Do it now for ${money(price)}`}</button>
      </div>
      <p className="hint">The work takes {duration(lasts)}, and it cannot leave before that.</p>
    </div>
  );
}

const by: Record<LineCare['book'][number]['by'], string> = { you: 'You decided it', rule: 'By your rule', emergency: 'After an emergency' };

function ServiceBook({ line, care }: { line: Line; care: LineCare }) {
  return (
    <details className="care-who">
      <summary>Service book<small>{care.book.length ? `last entry ${said(care.book[0]!.at)}` : 'empty'}</small></summary>
      {care.book.length === 0 && <p className="hint">No stamp yet. The first repair is the first page.</p>}
      <ol>
        {care.book.map((e) => (
          <li key={`${e.at}-${e.what}`} className="book-page">
            <b>{workName(line.kind, e.what)}{e.quality === 'cheap' && ' (cheap)'}</b><b>{money(e.price)}</b>
            <small>{[e.stop && stopName(line, e.stop), e.was !== null && `the old one had ${Math.round(e.was)}%`, by[e.by]].filter(Boolean).join(', ')}.</small>
            <small>{past(e.at)}</small>
          </li>
        ))}
      </ol>
    </details>
  );
}
