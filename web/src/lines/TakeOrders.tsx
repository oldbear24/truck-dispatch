import { useEffect, useState } from 'react';
import { failureOf } from '../decision';
import { Failed } from '../Failed';
import { clock, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { type Line, type LineOrder, quoteTake, takeOrder, takeOrders } from './api';
import { paintOf } from './carrier';
import { usePlaceText } from './Order';
import { reloadLines } from './useLines';
import { bringerOf, goodsOf, kindOf } from './words';

/** The server takes so many at once. */
export const mostAtOnce = 20;

type Price = { price: number; arrivesAt: number | null };

/** The buttons for an open order: more from the same stop with it, trucks that bring their loads, and taking it all with one click. */
export function TakeOrders({ line, order }: { line: Line; order: LineOrder }) {
  const placeText = usePlaceText();
  const { low, stop } = kindOf[line.kind];
  // An older server takes one at a time and sends no trucks.
  const canMore = line.hiresAtStart !== undefined;
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [hires, setHires] = useState<boolean | null>(null);
  const hire = canMore && (hires ?? line.hiresAtStart ?? false);
  const others = line.offers.filter((o) => o.from === order.from && o.id !== order.id);
  // Somebody else can take one of them in the meantime.
  const all = [order, ...others.filter((o) => chosen.has(o.id))].slice(0, mostAtOnce);
  const ids = all.map((o) => o.id);
  const { run, isBusy, failure } = useDecision(`line-orders-${order.id}`);
  const { price, error } = usePrice(hire ? ids : [], failure);

  if (!line.carriers.length) return <div className="buttons"><Link to={{ panel: 'trucks', isDealer: true }} className="action">Get your first {low}</Link></div>;
  const canTake = !isBusy && (!hire || price !== null);
  const take = async () => {
    if (!canTake) return;
    const cost = hire ? price!.price : 0;
    const done = canMore ? await run([ids, hire, cost], (key) => takeOrders(ids, hire, cost, key)) : await run('take', (key) => takeOrder(order.id, key));
    if (done !== undefined) void reloadLines();
  };
  const loads = all.reduce((sum, o) => sum + o.loads, 0);
  const what = all.length === 1 ? 'this order' : plural(all.length, 'order');
  const van = bringerOf(line);
  return (
    <>
      {canMore && others.length > 0 && (
        <fieldset className="more-orders">
          <legend>Take more with it</legend>
          {others.map((o) => {
            const isOn = chosen.has(o.id);
            const isFull = !isOn && all.length >= mostAtOnce;
            return (
              <label key={o.id} className={isOn ? 'is-on' : undefined}>
                <input type="checkbox" checked={isOn} disabled={isFull} onChange={() => setChosen((old) => { const next = new Set(old); if (!next.delete(o.id)) next.add(o.id); return next; })} />
                <i className="box" style={{ background: paintOf(o.cargo) }} />
                <span><b>{goodsOf(o)}</b><small>to {placeText(o.toPlace)}</small></span>
                <strong>{money(o.pay)}</strong>
              </label>
            );
          })}
        </fieldset>
      )}
      {all.length > 1 && <p className="order-sum" aria-live="polite"><strong>{money(all.reduce((sum, o) => sum + o.pay, 0))}</strong> for {plural(all.length, 'order')} with {plural(loads, 'load')} together</p>}
      {canMore && (
        <button type="button" role="switch" aria-checked={hire} className="plan-switch service-switch" onClick={() => setHires(!hire)}>
          <b>Hired {van}s bring the loads to the {stop}</b>
          <span>{!hire ? `You send ${van}s yourself, own ones or hired ones.` : price ? `They leave at once${price.arrivesAt !== null ? `, and the last one is there at ${clock(price.arrivesAt)}` : ''}. That costs ${money(price.price)} now.` : error ? 'The price is not there at the moment.' : 'One moment…'}</span>
          <i className="lever" aria-hidden="true" />
        </button>
      )}
      <div className="buttons">
        <button type="button" className="action" aria-disabled={!canTake} onClick={() => void take()}>
          {isBusy ? 'One moment…' : `Take ${what}${hire && price ? ` for ${money(price.price)}` : ''}`}
        </button>
      </div>
      <Failed failure={failure ?? (hire && error ? failureOf(error) : null)} />
    </>
  );
}

/** What the trucks cost for these orders. It is asked for again when they change, and after something did not work. */
function usePrice(ids: readonly number[], failure: unknown): { price: Price | null; error: Error | null } {
  const key = ids.join();
  const [known, setKnown] = useState<{ key: string; price: Price | null; error: Error | null }>({ key: '', price: null, error: null });
  useEffect(() => {
    if (!key) return;
    let isOver = false;
    quoteTake(key.split(',').map(Number)).then(
      (price) => { if (!isOver) setKnown({ key, price, error: null }); },
      (e: unknown) => { if (!isOver) setKnown({ key, price: null, error: e instanceof Error ? e : new Error(String(e)) }); },
    );
    return () => { isOver = true; };
  }, [key, failure]);
  return known.key === key ? known : { price: null, error: null };
}
