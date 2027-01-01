import { Fragment, type ReactNode, useEffect, useRef } from 'react';
import type { Address } from '../address';
import { dressYard, type Yard } from '../api';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { missing } from '../shop/Bill';
import type { Item, Rules } from '../decorRules';
import type { DecorItem, DecorSlot } from '../yard/decor/catalogue';
import { slotsIn, yardRules } from '../yard/decor/rules';
import './yards.css';

/** What gets another look: a yard, the land beside a terminal, an airport or a port, or the own flat. */
export interface Dressed<S extends string, I extends Item> {
  /** The places and things that there are. */
  rules: Rules<S, I>;
  look: Partial<Record<S, I['id']>>;
  owned: Partial<Record<I['id'], number>>;
  key: string;
  /** Its page. */
  home: Address;
  /** Above the title. */
  title: string;
  /** For screen readers. */
  label: string;
  /** Its places, in groups if they have names. */
  groups: readonly { name?: string; slots: readonly S[] }[];
  /** Where one sees a place, if that is not its page. */
  homeOf?: (slot: S) => Address;
  /** Names of its own, and what is in a place that the player has left empty. */
  slotName?: (slot: S) => string | undefined;
  itemName?: (id: string) => string | undefined;
  empty?: (slot: S) => string | undefined;
  /** What a thing is good for. */
  use?: (item: I) => string | undefined;
  /** It is not paid by the company. `more` shows where such money comes from. */
  purse?: { name: string; more: ReactNode };
  dress: (look: Partial<Record<S, I['id']>>, price: number, key: string) => Promise<unknown>;
}
export const dressedYard = (yard: Yard): Dressed<DecorSlot, DecorItem> => ({
  rules: yardRules, look: yard.look, owned: yard.owned, groups: [{ slots: slotsIn(yard.size, yard.isHome) }],
  key: `yard-look-${yard.id}`, home: { panel: 'home', ...(!yard.isHome && { yard: yard.id }) }, title: 'Your yard', label: 'Decorate the yard', dress: (...wish) => dressYard(yard.id, ...wish),
});

interface Props<S extends string, I extends Item> {
  yard: Dressed<S, I>;
  /** What the player has tried so far, or how the yard is. */
  look: Dressed<S, I>['look'];
  onLook: (look: Dressed<S, I>['look']) => void;
  slot: S | null;
  balance: number | null;
  onDone: () => void;
}

/** Something gets another look. Everything can be tried for free, and stands in the picture at once. */
export function DecorPanel<S extends string, I extends Item>({ yard, look, onLook, slot, balance, onDone }: Props<S, I>) {
  const { rules, purse } = yard;
  const { places, itemsFor, itemOf, put, toBuy, priceOf, spare, sameLook } = rules;
  const { run, isBusy, failure, clear } = useDecision(yard.key);
  const isChanged = !sameLook(look, yard.look);
  const price = priceOf(look, yard.owned);
  const lacks = missing(price, balance);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { void body.current?.scrollTo(0, 0); }, [slot]); // scrollTo returns a promise in newer browsers
  const change = (next: typeof look) => {
    if (isBusy) return;
    clear();
    onLook(next);
  };
  const pay = async () => {
    if (!isChanged || lacks > 0 || balance === null) return;
    if (await run({ look, price }, (key) => yard.dress(look, price, key)) !== undefined) onDone();
  };
  const all = rules.fill(look, yard.groups.flatMap((g) => g.slots));
  const slotName = (s: S) => yard.slotName?.(s) ?? places[s].name;
  const itemName = ({ id, name }: { id: string; name: string }) => yard.itemName?.(id) ?? name;
  const at = { ...yard.home, isDecor: true };
  const nameIn = (s: S) => { const item = all[s] && itemOf(all[s]); return item && itemName(item); };
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label={yard.label}>
      <header>
        <p>{slot ? <Link to={at} className="quiet with-icon"><Icon name="back" />All places</Link> : yard.title}</p>
        <h2>{slot ? slotName(slot) : 'Decorate'}</h2>
        <button type="button" className="quiet" onClick={() => leave(yard.home)}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div ref={body} className="plot-body" inert={isBusy}>
        {!slot && yard.groups.map((group, i) => (
          <Fragment key={group.name ?? i}>
            {group.name && <h3 className="decor-group">{group.name}</h3>}
            <ul className="decor-slots">
              {group.slots.map((s) => (
                <li key={s}>
                  <Link to={{ ...at, ...yard.homeOf?.(s), slot: s }} data-choice={`slot-${s}`}><span>{slotName(s)}</span><b className={all[s] ? undefined : 'is-empty'}>{nameIn(s) ?? yard.empty?.(s) ?? 'Empty'}</b></Link>
                </li>
              ))}
            </ul>
          </Fragment>
        ))}
        {slot && (
          <fieldset className="plot-kinds decor-items">
            <legend className="sr-only">{slotName(slot)}</legend>
            {!places[slot].isNeeded && <Choice name={yard.empty?.(slot) ?? 'Nothing'} isChosen={!all[slot]} onChoose={() => change(put(look, slot, null))} />}
            {itemsFor(slot).map((item) => {
              const isChosen = all[slot] === item.id;
              const has = spare(item.id, put(look, slot, null), yard.owned) > 0;
              return <Choice key={item.id} name={itemName(item)} use={yard.use?.(item)} price={item.price === 0 ? 'Free' : has ? 'Yours' : money(item.price * 100)} isChosen={isChosen} onChoose={() => change(put(look, slot, item.id))} />;
            })}
          </fieldset>
        )}
      </div>
      <footer>
        {!isChanged ? <p className="hint">{slot ? 'Try what you like. You pay only when you keep it.' : 'Tap a place in the picture or in the list.'}</p> : (
          <>
            <Failed failure={failure} />
            {toBuy(look, yard.owned).map(({ item, count, price: costs }) => <p key={item.id} className="plot-deal"><span>{count > 1 && `${count} × `}{itemName(item)}</span><b>{money(costs)}</b></p>)}
            {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more{purse && ` ${purse.name}`}. Your ideas stay here until you come back. {purse?.more}</p>}
            <button type="button" className="action" aria-disabled={isBusy || lacks > 0} onClick={pay}>{isBusy ? 'One moment…' : price ? `Buy it for ${money(price)}` : 'Keep it'}</button>
            <button type="button" className="quiet" onClick={() => change(yard.look)}>Back to how it was</button>
          </>
        )}
      </footer>
    </section>
  );
}

function Choice({ name, use, price, isChosen, onChoose }: { name: string; use?: string; price?: string; isChosen: boolean; onChoose: () => void }) {
  return (
    <label>
      <input type="radio" name="decor" checked={isChosen} onChange={onChoose} />
      <b>{name}</b>
      <span className="when">{price}</span>
      {use && <span className="purpose">{use}</span>}
    </label>
  );
}
