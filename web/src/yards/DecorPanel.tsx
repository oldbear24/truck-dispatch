import { useEffect, useRef } from 'react';
import { dressYard, type Yard } from '../api';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { missing } from '../shop/Bill';
import { type DecorSlot, decorSlots, type YardLook } from '../yard/decor/catalogue';
import { itemOf, itemsFor, lookOf, priceOf, put, sameLook, slotsIn, spare, toBuy } from '../yard/decor/rules';
import './yards.css';

interface Props {
  yard: Yard;
  /** What the player has tried so far, or how the yard is. */
  look: YardLook;
  onLook: (look: YardLook) => void;
  slot: DecorSlot | null;
  balance: number | null;
  onDone: () => void;
}

/** The yard gets another look. Everything can be tried for free, and stands in the picture at once. */
export function DecorPanel({ yard, look, onLook, slot, balance, onDone }: Props) {
  const { run, isBusy, failure, clear } = useDecision(`yard-look-${yard.id}`);
  const isChanged = !sameLook(look, yard.look);
  const price = priceOf(look, yard.owned);
  const lacks = missing(price, balance);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { void body.current?.scrollTo(0, 0); }, [slot]); // scrollTo returns a promise in newer browsers
  const change = (next: YardLook) => {
    if (isBusy) return;
    clear();
    onLook(next);
  };
  const pay = async () => {
    if (!isChanged || lacks > 0 || balance === null) return;
    if (await run({ look, price }, (key) => dressYard(yard.id, look, price, key)) !== undefined) onDone();
  };
  const all = lookOf(look, yard.size, yard.isHome);
  const at = { panel: 'home', isDecor: true, ...(!yard.isHome && { yard: yard.id }) } as const;
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label="Decorate the yard">
      <header>
        <p>{slot ? <Link to={at} className="quiet with-icon"><Icon name="back" />All places</Link> : 'Your yard'}</p>
        <h2>{slot ? decorSlots[slot].name : 'Decorate'}</h2>
        <button type="button" className="quiet" onClick={() => leave({ panel: 'home', ...(!yard.isHome && { yard: yard.id }) })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div ref={body} className="plot-body" inert={isBusy}>
        {!slot && (
          <ul className="decor-slots">
            {slotsIn(yard.size, yard.isHome).map((s) => (
              <li key={s}>
                <Link to={{ ...at, slot: s }} data-choice={`slot-${s}`}><span>{decorSlots[s].name}</span><b className={all[s] ? undefined : 'is-empty'}>{all[s] ? itemOf(all[s])!.name : 'Empty'}</b></Link>
              </li>
            ))}
          </ul>
        )}
        {slot && (
          <fieldset className="plot-kinds decor-items">
            <legend className="sr-only">{decorSlots[slot].name}</legend>
            {!('isNeeded' in decorSlots[slot]) && <Choice name="Nothing" isChosen={!all[slot]} onChoose={() => change(put(look, slot, null))} />}
            {itemsFor(slot).map((item) => {
              const isChosen = all[slot] === item.id;
              const has = spare(item.id, put(look, slot, null), yard.owned) > 0;
              return <Choice key={item.id} name={item.name} price={item.price === 0 ? 'Free' : has ? 'Yours' : money(item.price * 100)} isChosen={isChosen} onChoose={() => change(put(look, slot, item.id))} />;
            })}
          </fieldset>
        )}
      </div>
      <footer>
        {!isChanged ? <p className="hint">{slot ? 'Try what you like. You pay only when you keep it.' : 'Tap a place in the picture or in the list.'}</p> : (
          <>
            <Failed failure={failure} />
            {toBuy(look, yard.owned).map(({ item, count, price: costs }) => <p key={item.id} className="plot-deal"><span>{count > 1 && `${count} × `}{item.name}</span><b>{money(costs)}</b></p>)}
            {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more. Your ideas stay here until you come back.</p>}
            <button type="button" className="action" aria-disabled={isBusy || lacks > 0} onClick={pay}>{isBusy ? 'One moment…' : price ? `Buy it for ${money(price)}` : 'Keep it'}</button>
            <button type="button" className="quiet" onClick={() => change(yard.look)}>Back to how it was</button>
          </>
        )}
      </footer>
    </section>
  );
}

function Choice({ name, price, isChosen, onChoose }: { name: string; price?: string; isChosen: boolean; onChoose: () => void }) {
  return (
    <label>
      <input type="radio" name="decor" checked={isChosen} onChange={onChoose} />
      <b>{name}</b>
      <span className="when">{price}</span>
    </label>
  );
}
