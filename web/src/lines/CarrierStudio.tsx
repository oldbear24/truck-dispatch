import { useDeferredValue, useState } from 'react';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { money, plural } from '../format';
import { CarrierView } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { useKeys } from '../hooks/useKeys';
import { Icon } from '../Icon';
import { leave } from '../navigation';
import { Bill, missing } from '../shop/Bill';
import { ColourChoice } from '../shop/ColourChoice';
import '../shop/shop.css';
import { longestName } from '../shop/vehicle';
import { type Carrier, dressCarrier, type Line, type LineLook } from './api';
import { type CarrierDress, changesOf, extraName, priceOf, schemes, takeBack, tidy } from './dress';
import { type Colours, firstLook } from './look';
import { kindOf, nameOf } from './words';

interface Props {
  line: Line;
  carrier: Carrier;
  /** How it is now. */
  dress: CarrierDress;
  company: Colours;
  balance: number | null;
  onDone: () => void;
}

interface Step { dress: CarrierDress; /** Moving a colour or typing a name is one step, and not a hundred. */ about: string | null }
const mostSteps = 200;
/** What the player has tried so far outlives this page, so that nobody loses it. */
const tried = new Map<number, readonly Step[]>();

/** The workshop where a train, a plane or a boat gets its name, its colours and what makes it special. Everything can be tried for free, as for a truck. */
export function CarrierStudio({ line, carrier, dress: now, company, balance, onDone }: Props) {
  const cityName = useCityName();
  const [steps, setSteps] = useState<readonly Step[]>(() => tried.get(carrier.id) ?? []);
  const { run, isBusy, failure, clear } = useDecision(`look-of-${carrier.id}`);
  const next = steps.at(-1)?.dress ?? now;
  // While a colour moves, the model follows when the browser has time for it.
  const drawn = useDeferredValue(next);
  const { looks } = line;
  const name = nameOf(line.kind, carrier);
  const byNumber = nameOf(line.kind, { name: null, number: carrier.number });
  const keep = (all: readonly Step[]) => {
    if (isBusy) return;
    tried.set(carrier.id, all.slice(-mostSteps));
    setSteps(all.slice(-mostSteps));
    clear();
  };
  const put = (dress: CarrierDress, about: string | null = null) => keep([...(about !== null && steps.at(-1)?.about === about ? steps.slice(0, -1) : steps), { dress, about }]);
  const look = (change: Partial<LineLook>, about: string | null = null) => put({ ...next, look: { ...next.look, ...change } }, about);
  const canUndo = steps.length > 0;
  const undo = () => keep(steps.slice(0, -1));
  useKeys((e) => {
    if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || !canUndo) return;
    // In a text field the browser takes back letters.
    if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    e.preventDefault();
    undo();
  });
  if (!looks) return null;
  const list = changesOf(now, next, looks);
  const price = priceOf(now, next, looks);
  const lacks = missing(price, balance);
  const canPay = list.length > 0 && balance !== null && lacks === 0;
  const pay = async () => {
    if (!canPay || isBusy) return;
    const wanted = tidy(next);
    if (await run([wanted, price], (key) => dressCarrier(carrier.id, wanted.name, wanted.look, price, key)) === undefined) return;
    tried.delete(carrier.id);
    onDone();
  };
  return (
    <section className="panel studio" aria-label={`Decorate ${name}`} data-panel="trucks" tabIndex={-1}>
      <div className="studio-view">
        <CarrierView look={firstLook(line, carrier, company, { dress: drawn, cityName })} />
        <button type="button" className="plain with-icon way-out" title="Back (Escape)" onClick={() => leave()}><Icon name="back" />{name}</button>
        <div className="studio-steps">
          <button type="button" className="plain with-icon" aria-disabled={!canUndo} aria-keyshortcuts="Control+Z" title="Undo (Ctrl + Z)" onClick={() => { if (canUndo) undo(); }}><Icon name="undo" />Undo</button>
          <button type="button" className="plain" aria-disabled={list.length === 0} onClick={() => { if (list.length) put(now); }}>Back to how it was</button>
        </div>
      </div>
      <section className="details studio-tools" aria-label="What to change" tabIndex={-1}>
        <div className="scroll" inert={isBusy}>
          <div className="fields">
            <label>
              Its name
              <input value={next.name ?? ''} maxLength={longestName} autoComplete="off" placeholder={byNumber} onChange={(e) => put({ ...next, name: e.target.value }, 'name')} />
              <small>A name is free. Without one, it is called {byNumber}.</small>
            </label>
          </div>
          <p className="hint">New paint costs {money(looks.paint)}, for the colours and the pattern together.</p>
          <ColourChoice id="main" legend="Main colour" usual={looks.usual.main} colour={next.look.main} onPaint={(main, isMoving) => look({ main }, isMoving ? 'main' : null)} />
          <ColourChoice id="second" legend="Second colour" usual={looks.usual.second} colour={next.look.second} onPaint={(second, isMoving) => look({ second }, isMoving ? 'second' : null)} />
          <fieldset className="place">
            <legend>Pattern</legend>
            <div className="chips">{schemes.map((s) => <label key={s.id}><input type="radio" name="scheme" className="sr-only" checked={s.id === next.look.scheme} onChange={() => look({ scheme: s.id })} />{s.name}</label>)}</div>
            <p className="hint">{schemes.find((s) => s.id === next.look.scheme)?.description}</p>
          </fieldset>
          {looks.extras.length > 0 && (
            <fieldset className="place">
              <legend>Extras</legend>
              <div className="chips">
                {looks.extras.map((e) => {
                  const isOn = next.look.extras.includes(e.id);
                  return <label key={e.id}><input type="checkbox" className="sr-only" checked={isOn} onChange={() => look({ extras: isOn ? next.look.extras.filter((x) => x !== e.id) : [...next.look.extras, e.id] })} />{extraName[e.id] ?? e.id} <small>{now.look.extras.includes(e.id) ? 'on it now' : money(e.price)}</small></label>;
                })}
              </div>
            </fieldset>
          )}
        </div>
        <div className="actions">
          <Failed failure={list.length ? failure : null} />
          {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more. Your ideas stay here until you come back, or you take something off again.</p>}
          {list.length ? (
            <>
              <details className="changes">
                <summary>{plural(list.length, 'change')}</summary>
                <ul>{list.map((c) => <li key={c.id}><span>{c.text}</span><span>{c.price ? money(c.price) : 'free'}</span><button type="button" className="tool" aria-label={`Take back: ${c.text}`} title="Take back" onClick={() => put(takeBack(now, next, c.id))}><Icon name="close" /></button></li>)}</ul>
              </details>
              {now.look.extras.some((id) => !next.look.extras.includes(id)) && <p className="hint">What you take off is gone, and costs its price again.</p>}
              <div className="result">
                <Bill what="Price of all changes" price={price} balance={balance} />
                <button type="button" className="action" aria-disabled={!canPay || isBusy} onClick={pay}>{isBusy ? 'One moment…' : price ? `Pay ${money(price)}` : 'Keep it'}</button>
              </div>
            </>
          ) : <p className="hint">Try whatever you like. You pay only when you keep it. The {kindOf[line.kind].low} can be on its way meanwhile.</p>}
        </div>
      </section>
    </section>
  );
}
