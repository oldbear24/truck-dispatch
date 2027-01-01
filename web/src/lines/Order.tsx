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
import { giveOrderBack, type Hire, hireTrucks, type Line, type LineLoad, type LineOrder, type LineStop, takeOrder } from './api';
import { paintOf } from './carrier';
import { useTrailers } from '../trailers/trailers';
import { isStranded } from './store';
import { officeText } from './landWords';
import { reloadLines } from './useLines';
import { trailerNeed } from './wagonWords';
import { bringerOf, countsOf, goodsOf, kindOf, lastAt, stageName, stages, stopName } from './words';

/** "Malešice, Prague" */
export function usePlaceText() {
  const [place, cityOf, city] = [usePlaceName(), useCityOfPlace(), useCityName()];
  return (id: string) => { const at = cityOf(id); return [shortPlaceName(place(id) ?? 'a customer'), at && city(at)].filter(Boolean).join(', '); };
}

/** It comes from the own goods shed, as loads come from the own warehouse. */
export const OnlyYours = () => <span className="needs is-own"><Icon name="warehouse" />Only yours</span>;

/** An order that anybody can take. One that was just taken stays in its place, so that nothing moves below the mouse. */
export function Offer({ order, isTaken, now, onTake }: { order: LineOrder; isTaken: boolean; now: number; onTake: () => void }) {
  const placeText = usePlaceText();
  const { run, isBusy, failure } = useDecision(`line-order-${order.id}`);
  const take = async () => { onTake(); if (await run('take', (key) => takeOrder(order.id, key)) !== undefined) void reloadLines(); };
  return (
    <li className={isTaken ? 'offer-line is-taken' : 'offer-line'}>
      <i className="box" style={{ background: paintOf(order.cargo) }} />
      <div>
        <b>{goodsOf(order)}{order.isOwn && <OnlyYours />}</b>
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
  const beside = order.hire.beside ?? order.hire.brno;
  const poor = order.items.filter((l) => l.waitsFor === 'money').length;
  return (
    <li className="line-card order-card">
      <div className="order-head">
        <i className="box" style={{ background: paintOf(order.cargo) }} />
        <div><b>{goodsOf(order)}{order.isOwn && <OnlyYours />}</b><span>{placeText(order.fromPlace)} to {placeText(order.toPlace)}</span></div>
        <div className="order-pay"><strong>{money(order.pay)}</strong>{order.dueAt !== null && <span className={isLate ? 'is-bad' : undefined}>{isLate && <Icon name="warning" />}{isLate ? `Late since ${clock(order.dueAt)}` : `Deliver all by ${clock(order.dueAt)}`}</span>}</div>
      </div>
      <ol className="load-stages">
        {stages.map((s, i) => (
          <li key={s.state} className={counts[i] ? 'is-here' : undefined}>
            <b>{counts[i]}</b><span>{stageName(s, line)}</span>
            {s.state === 'toStop' && first !== null && <small>there at {clock(first)}</small>}
            {s.state === 'toCustomer' && last !== null && <small>there at {clock(last)}</small>}
          </li>
        ))}
      </ol>
      {poor > 0 && <p className="hint is-bad">{plural(poor, 'load')} {poor === 1 ? 'waits' : 'wait'} because there is not enough money. Hired {bringerOf(line)}s come by themselves as soon as there is.</p>}
      <Trucks line={line} order={order} loads={order.items.filter((l) => l.state === 'atCustomer')} hire={order.hire.first} goal={stopName(line, order.from)} fleet={fleet} />
      <Trucks line={line} order={order} loads={order.items.filter((l) => l.state === 'inFarStore' && !isStranded(l))} hire={order.hire.last} goal={placeText(order.toPlace)} fleet={fleet} />
      {beside && line.alternate && <Trucks line={line} order={order} loads={order.items.filter(isStranded)} hire={beside} goal={placeText(order.toPlace)} at={line.alternate} fleet={fleet} />}
      {counts[0] === order.items.length && <GiveBack order={order} />}
    </li>
  );
}

/** Loads that need a truck or a van: a hired one, or one of the company. */
function Trucks({ line, order, loads, hire, goal, at, fleet }: { line: Line; order: LineOrder; loads: readonly LineLoad[]; hire: Hire; goal: string; /** Only where the loads are not at one of the two stops. */ at?: LineStop; fleet: Truck[] }) {
  const cityOf = useCityOfPlace();
  const cityName = useCityName();
  const isFirst = loads[0]?.state === 'atCustomer';
  const { run, isBusy, failure } = useDecision(`line-hire-${order.id}-${isFirst ? 'first' : at ? at.id : 'last'}`);
  const trailers = useTrailers();
  if (!loads.length) return null;
  const type = bringerOf(line);
  const own = at ? undefined : loads.find((l) => l.freightId !== null);
  const from = isFirst ? cityOf(order.fromPlace) : line.stops.find((s) => s.id === order.to)?.city ?? null;
  const isNear = from !== null && visibleCities(fleet.filter((t) => t.type === type)).has(from);
  // Seen before the click, and not only when the truck is refused
  const need = trailerNeed(order, fleet, trailers, isNear ? from : null, cityName);
  const less = at ? undefined : officeText(line, isFirst ? order.from : order.to);
  const send = async (n: number) => {
    if (isBusy) return;
    const ids = loads.slice(0, n).map((l) => l.id);
    // The server says the price of one, and checks the price of all together.
    const price = hire.price * n;
    if (await run([ids, price], (key) => hireTrucks(ids, price, key)) !== undefined) void reloadLines();
  };
  return (
    <div className="need-trucks">
      <p>{at && `The ${kindOf[line.kind].low} has landed at ${at.name}. `}{plural(loads.length, 'load')} {loads.length === 1 ? 'has' : 'have'} to go {at && 'from there '}to {goal}. A hired {type} takes one load and needs {duration(hire.lasts)}.{less && ` It costs ${less}.`}</p>
      <div className="buttons">
        <button type="button" className="action" aria-disabled={isBusy} onClick={() => send(loads.length)}>{isBusy ? 'One moment…' : `Hire ${plural(loads.length, type)} for ${money(hire.price * loads.length)}`}</button>
        {loads.length > 1 && <button type="button" className="plain" aria-disabled={isBusy} onClick={() => send(1)}>Only one, {money(hire.price)}</button>}
        {own && isNear && need?.can !== false && <Link to={{ panel: 'freight', offer: own.freightId! }} className="plain">Use an own {type}</Link>}
      </div>
      {need && !at && <p className={need.can ? 'trailer-need' : 'trailer-need is-missing'}><Icon name={need.needs} />{need.text}</p>}
      {!(need && !need.can && isNear && !at) && <p className="hint">{at ? `Or take them along when the ${kindOf[line.kind].low} flies on.` : isNear ? `An own ${type} gets no money for this load, because the order pays for all of it at the end.` : `An own ${type} can do it, too, but none of yours is in ${from ? cityName(from) : 'that city'}.`}</p>}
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
