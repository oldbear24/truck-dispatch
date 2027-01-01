import { useEffect, useRef } from 'react';
import type { Address } from '../address';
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

/** What gets another look: a yard, or the land beside a terminal, an airport or a port. */
export interface Dressed extends Pick<Yard, 'size' | 'isHome' | 'look' | 'owned'> { key: string; /** Its page. */ home: Address; /** Above the title. */ title: string; /** Which places it has, if they are not those of a yard, and what they and some things are called there. */ slots?: DecorSlot[]; slotName?: (slot: DecorSlot) => string | undefined; itemName?: (id: string) => string | undefined; /** What is in an empty place. */ empty?: (slot: DecorSlot) => string | undefined; dress: (look: YardLook, price: number, key: string) => Promise<unknown> }
export const dressedYard = (yard: Yard): Dressed => ({ ...yard, key: `yard-look-${yard.id}`, home: { panel: 'home', ...(!yard.isHome && { yard: yard.id }) }, title: 'Your yard', dress: (...wish) => dressYard(yard.id, ...wish) });

interface Props {
  yard: Dressed;
  /** What the player has tried so far, or how the yard is. */
  look: YardLook;
  onLook: (look: YardLook) => void;
  slot: DecorSlot | null;
  balance: number | null;
  onDone: () => void;
}

/** The yard gets another look. Everything can be tried for free, and stands in the picture at once. */
export function DecorPanel({ yard, look, onLook, slot, balance, onDone }: Props) {
  const { run, isBusy, failure, clear } = useDecision(yard.key);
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
    if (await run({ look, price }, (key) => yard.dress(look, price, key)) !== undefined) onDone();
  };
  const all = lookOf(look, yard.size, yard.isHome);
  const slotName = (s: DecorSlot) => yard.slotName?.(s) ?? decorSlots[s].name;
  const itemName = ({ id, name }: { id: string; name: string }) => yard.itemName?.(id) ?? name;
  const at = { ...yard.home, isDecor: true };
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label="Decorate the yard">
      <header>
        <p>{slot ? <Link to={at} className="quiet with-icon"><Icon name="back" />All places</Link> : yard.title}</p>
        <h2>{slot ? slotName(slot) : 'Decorate'}</h2>
        <button type="button" className="quiet" onClick={() => leave(yard.home)}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div ref={body} className="plot-body" inert={isBusy}>
        {!slot && (
          <ul className="decor-slots">
            {(yard.slots ?? slotsIn(yard.size, yard.isHome)).map((s) => (
              <li key={s}>
                <Link to={{ ...at, slot: s }} data-choice={`slot-${s}`}><span>{slotName(s)}</span><b className={all[s] ? undefined : 'is-empty'}>{all[s] ? itemName(itemOf(all[s])!) : yard.empty?.(s) ?? 'Empty'}</b></Link>
              </li>
            ))}
          </ul>
        )}
        {slot && (
          <fieldset className="plot-kinds decor-items">
            <legend className="sr-only">{slotName(slot)}</legend>
            {!('isNeeded' in decorSlots[slot]) && <Choice name={yard.empty?.(slot) ?? 'Nothing'} isChosen={!all[slot]} onChoose={() => change(put(look, slot, null))} />}
            {itemsFor(slot).map((item) => {
              const isChosen = all[slot] === item.id;
              const has = spare(item.id, put(look, slot, null), yard.owned) > 0;
              return <Choice key={item.id} name={itemName(item)} price={item.price === 0 ? 'Free' : has ? 'Yours' : money(item.price * 100)} isChosen={isChosen} onChoose={() => change(put(look, slot, item.id))} />;
            })}
          </fieldset>
        )}
      </div>
      <footer>
        {!isChanged ? <p className="hint">{slot ? 'Try what you like. You pay only when you keep it.' : 'Tap a place in the picture or in the list.'}</p> : (
          <>
            <Failed failure={failure} />
            {toBuy(look, yard.owned).map(({ item, count, price: costs }) => <p key={item.id} className="plot-deal"><span>{count > 1 && `${count} × `}{itemName(item)}</span><b>{money(costs)}</b></p>)}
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
