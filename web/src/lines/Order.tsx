import { useState } from 'react';
import type { Truck } from '../api';
import { useCityName, useCityOfPlace, usePlaceName } from '../cities';
import { Failed } from '../Failed';
import { visibleCities } from '../fleet';
import { clock, duration, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { shortPlaceName } from '../places';
import { giveOrderBack, hireTrucks, type Line, type LineOrder, takeOrder } from './api';
import { paintOf } from './carrier';
import { reloadLines } from './useLines';
import { countsOf, goodsOf, lastAt, stageName, stages, stopName } from './words';

/** "Malešice, Prague" */
function usePlaceText() {
  const [place, cityOf, city] = [usePlaceName(), useCityOfPlace(), useCityName()];
  return (id: string) => { const at = cityOf(id); return [shortPlaceName(place(id) ?? 'a customer'), at && city(at)].filter(Boolean).join(', '); };
}

/** An order that anybody can take. One that was just taken stays in its place, so that nothing moves below the mouse. */
export function Offer({ order, isTaken, now, onTake }: { order: LineOrder; isTaken: boolean; now: number; onTake: () => void }) {
  const placeText = usePlaceText();
  const { run, isBusy, failure } = useDecision(`line-order-${order.id}`);
  const take = async () => { onTake(); if (await run('take', (key) => takeOrder(order.id, key)) !== undefined) void reloadLines(); };
  return (
    <li className={isTaken ? 'offer-line is-taken' : 'offer-line'}>
      <i className="box" style={{ background: paintOf(order.cargo) }} />
      <div>
        <b>{goodsOf(order)}</b>
        <span>{placeText(order.fromPlace)} to {placeText(order.toPlace)}</span>
        <span>{isTaken ? 'It is in the list of your orders now.' : `${duration(order.dueMs)} to deliver it. Open for ${duration(order.expiresAt - now)}`}</span>
        <Failed failure={failure} />
      </div>
      <strong>{money(order.pay)}</strong>
      <button type="button" className="plain" aria-disabled={isBusy || isTaken} aria-label={`${isTaken ? 'You have the order' : 'Take the order'}: ${goodsOf(order)}`} onClick={() => { if (!isBusy && !isTaken) void take(); }}>{isTaken ? 'Taken' : isBusy ? 'One moment…' : 'Take it'}</button>
    </li>
  );
}

/** An order of the company, and where each of its loads is now. */
export function OrderCard({ line, order, fleet, now }: { line: Line; order: LineOrder; fleet: Truck[]; now: number }) {
  const placeText = usePlaceText();
  const counts = countsOf(order);
  const isLate = order.dueAt !== null && now > order.dueAt;
  const [first, last] = [lastAt(order, 'toStop'), lastAt(order, 'toCustomer')];
  return (
    <li className="line-card order-card">
      <div className="order-head">
        <i className="box" style={{ background: paintOf(order.cargo) }} />
        <div><b>{goodsOf(order)}</b><span>{placeText(order.fromPlace)} to {placeText(order.toPlace)}</span></div>
        <div className="order-pay"><strong>{money(order.pay)}</strong>{order.dueAt !== null && <span className={isLate ? 'is-bad' : undefined}>{isLate && <Icon name="warning" />}{isLate ? `Late since ${clock(order.dueAt)}` : `Deliver all by ${clock(order.dueAt)}`}</span>}</div>
      </div>
      <ol className="load-stages">
        {stages.map((s, i) => (
          <li key={s.state} className={counts[i] ? 'is-here' : undefined}>
            <b>{counts[i]}</b><span>{stageName(s, line.kind)}</span>
            {s.state === 'toStop' && first !== null && <small>there at {clock(first)}</small>}
            {s.state === 'toCustomer' && last !== null && <small>there at {clock(last)}</small>}
          </li>
        ))}
      </ol>
      {counts[0]! > 0 && <Trucks order={order} state="atCustomer" goal={stopName(line, order.from)} fleet={fleet} />}
      {counts[4]! > 0 && <Trucks order={order} state="inFarStore" goal={placeText(order.toPlace)} fleet={fleet} />}
      {counts[0] === order.items.length && <GiveBack order={order} />}
    </li>
  );
}

/** Loads that need a truck: a hired one, or one of the company. */
function Trucks({ order, state, goal, fleet }: { order: LineOrder; state: 'atCustomer' | 'inFarStore'; goal: string; fleet: Truck[] }) {
  const cityOf = useCityOfPlace();
  const cityName = useCityName();
  const { run, isBusy, failure } = useDecision(`line-hire-${order.id}-${state}`);
  const loads = order.items.filter((l) => l.state === state);
  const hire = order.hire[state === 'atCustomer' ? 'first' : 'last'];
  const own = loads.find((l) => l.freightId !== null);
  const from = cityOf(state === 'atCustomer' ? order.fromPlace : order.to);
  const isNear = from !== null && visibleCities(fleet.filter((t) => t.type === 'truck')).has(from);
  const send = async (n: number) => {
    if (isBusy) return;
    const ids = loads.slice(0, n).map((l) => l.id);
    // The server says the price of one truck, and checks the price of all together.
    const price = hire.price * n;
    if (await run([ids, price], (key) => hireTrucks(ids, price, key)) !== undefined) void reloadLines();
  };
  return (
    <div className="need-trucks">
      <p>{plural(loads.length, 'load')} {loads.length === 1 ? 'has' : 'have'} to go to {goal}. A hired truck takes one load and needs {duration(hire.lasts)}.</p>
      <div className="buttons">
        <button type="button" className="action" aria-disabled={isBusy} onClick={() => send(loads.length)}>{isBusy ? 'One moment…' : `Hire ${plural(loads.length, 'truck')} for ${money(hire.price * loads.length)}`}</button>
        {loads.length > 1 && <button type="button" className="plain" aria-disabled={isBusy} onClick={() => send(1)}>Only one, {money(hire.price)}</button>}
        {own && isNear && <Link to={{ panel: 'freight', offer: own.freightId! }} className="plain">Use an own truck</Link>}
      </div>
      <p className="hint">{isNear ? 'An own truck gets no money for this load, because the order pays for all of it at the end.' : `An own truck can do it, too, but none of yours is in ${from ? cityName(from) : 'that city'}.`}</p>
      <Failed failure={failure} />
    </div>
  );
}

function GiveBack({ order }: { order: LineOrder }) {
  const [isAsking, setAsking] = useState(false);
  const { run, isBusy, failure } = useDecision(`line-back-${order.id}`);
  const give = async () => { if (await run(['back', order.giveBackFee], (key) => giveOrderBack(order.id, order.giveBackFee, key)) !== undefined) void reloadLines(); };
  if (!isAsking) return <button type="button" className="quiet" onClick={() => setAsking(true)}>Give this order back</button>;
  return (
    <div className="need-trucks">
      <p>The order goes away, and you get no money for it.</p>
      <div className="buttons">
        <button type="button" className="plain" aria-disabled={isBusy} onClick={() => { if (!isBusy) void give(); }}>{isBusy ? 'One moment…' : `Give it back, costs ${money(order.giveBackFee)}`}</button>
        <button type="button" className="quiet" onClick={() => setAsking(false)}>Keep it</button>
      </div>
      <Failed failure={failure} />
    </div>
  );
}

/** What came of an order. */
export const DoneLine = ({ order }: { order: LineOrder }) => (
  <li><span>{goodsOf(order)}</span>{order.state === 'givenBack' ? <span>Given back</span> : <span><b>{money(order.paid ?? 0)}</b>{!!order.penalty && `, ${money(order.penalty)} less because it was late`}</span>}</li>
);
