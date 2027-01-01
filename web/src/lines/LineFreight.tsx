import type { ReactNode } from 'react';
import type { Address } from '../address';
import type { Freight as Load, Truck } from '../api';
import { useCityOfPlace, useNames } from '../cities';
import { Failed } from '../Failed';
import { clock, duration, kilometres, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { useHeldList } from './useHeldList';
import { Lane } from '../panels/Places';
import { Split } from '../panels/Split';
import { type Line, type LineOrder, type Lines, takeOrder } from './api';
import { Broken } from './Broken';
import { paintOf } from './carrier';
import { FirstTrip, firstStep } from './FirstTrip';
import { DoneLine, OrderCard } from './Order';
import { countBy, pilesAt } from './store';
import { worksText } from './stayWords';
import { reloadLines } from './useLines';
import { goodsOf, kindOf, nameOf, questions } from './words';

/** Where the orders of a line are, and one of them. */
export const toOrders = (line: Line['id'], order?: number): Address => ({ panel: 'freight', line, ...(order !== undefined && { order }) });

interface Props {
  lines: Lines;
  line: Line;
  /** The number of an open order, or of an own one. */
  chosen: number | undefined;
  fleet: Truck[];
  now: number;
  /** The switch between the loads for trucks and everything else. */
  tabs: ReactNode;
}

/** Orders for own trains, planes or boats, at the same place and in the same look as the loads for trucks. */
export function LineFreight({ lines, line, chosen, fleet, now, tabs }: Props) {
  const names = useNames();
  const [held, hold] = useHeldList(line.offers);
  const { low } = kindOf[line.kind];
  const taken = line.orders.filter((o) => o.state === 'taken').sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  const offer = line.offers.find((o) => o.id === chosen);
  const own = line.orders.find((o) => o.id === chosen && o.state === 'taken');
  const list = (
    <>
      {tabs}
      {taken.length > 0 && (
        <section className="market own-orders" aria-label="Your orders">
          <header><h3>Your orders</h3></header>
          <ul className="board of-orders">{taken.map((o) => <li key={o.id}><Row line={line} order={o} now={now} chosen={chosen} /></li>)}</ul>
        </section>
      )}
      <div {...hold}>
        {line.stops.map((stop) => {
          const here = line.carriers.filter((c) => c.stop === stop.id && !c.trip);
          const offers = held.filter((o) => o.from === stop.id);
          return (
            <section key={stop.id} className="market" aria-label={`Orders from ${names.city(stop.city)}`}>
              <header>
                <h3>{names.city(stop.city)}</h3>
                {here.map((c) => <p key={c.id}><Icon name={kindOf[line.kind].icon} /><span>{nameOf(line.kind, c)} is here</span></p>)}
              </header>
              {offers.length === 0
                ? <p className="hint">There is no order at the moment. New ones come all day.</p>
                : <ul className="board of-orders">{offers.map((o) => <li key={o.id}><Row line={line} order={o} now={now} chosen={chosen} isGone={!line.offers.some((x) => x.id === o.id)} /></li>)}</ul>}
            </section>
          );
        })}
      </div>
    </>
  );
  return (
    <Split id="freight" list={list} about={offer ? 'The order' : 'Your orders'} isChosen={chosen !== undefined} hasOwnStart back="All orders">
      <div className="scroll line-freight">
        {questions(lines.lines).map((q) => <Broken key={`${q.carrier.id}-${q.emergency.at}`} {...q} now={now} />)}
        {offer ? <OfferPage line={line} order={offer} now={now} />
          : own ? <><h2>Your order</h2><ul className="line-list"><OrderCard line={line} order={own} fleet={fleet} now={now} /></ul><NextStep line={line} now={now} /></>
          : chosen !== undefined ? <div><h2>This order is gone</h2><p>Another company has taken it, or its time was over. Choose another one from the list.</p></div>
          : <OrdersPage line={line} taken={taken} fleet={fleet} now={now} low={low} />}
      </div>
    </Split>
  );
}

/** One line of the distance board, as for a load. */
function Row({ line, order, now, chosen, isGone = false }: { line: Line; order: LineOrder; now: number; chosen: number | undefined; isGone?: boolean }) {
  const [names, cityOf] = [useNames(), useCityOfPlace()];
  const isOwn = order.state === 'taken';
  const delivered = order.items.filter((l) => l.state === 'delivered').length;
  const isLate = isOwn && order.dueAt !== null && now > order.dueAt;
  const goal = cityOf(order.toPlace);
  const content = (
    <>
      <span className="place">{goal ? names.city(goal) : kindOf[line.kind].name}</span>
      <span className="far">{kilometres(line.meters)}</span>
      <span className="pay">{money(order.pay)}</span>
      <span className="cargo"><i className="box" style={{ background: paintOf(order.cargo) }} />{isGone ? 'No longer available' : goodsOf(order)}</span>
      <span className="rate">{money(order.pay / order.loads)} each</span>
      <Lane load={order as unknown as Load} />
      <span className={isLate ? 'known is-late' : 'known'}>{isOwn ? `${delivered} of ${order.loads} delivered${order.dueAt !== null ? `, ${isLate ? 'late since' : 'by'} ${clock(order.dueAt)}` : ''}` : `${duration(order.dueMs)} to deliver it`}</span>
    </>
  );
  return isGone ? <span className="is-gone">{content}</span> : <Link to={toOrders(line.id, order.id)} data-choice={`order-${order.id}`} aria-current={order.id === chosen || undefined}>{content}</Link>;
}

/** An open order, its whole way, and the button that takes it. */
function OfferPage({ line, order, now }: { line: Line; order: LineOrder; now: number }) {
  const [names, cityOf] = [useNames(), useCityOfPlace()];
  const { run, isBusy, failure } = useDecision(`line-order-${order.id}`);
  const { name, low } = kindOf[line.kind];
  const at = (place: string) => { const city = cityOf(place); return [names.place(place)?.name, city && names.city(city)].filter(Boolean).join(', '); };
  const [from, to] = [line.stops.find((s) => s.id === order.from), line.stops.find((s) => s.id === order.to)];
  const most = Math.max(0, ...line.carriers.map((c) => line.models.find((m) => m.id === c.model)?.maxLoads ?? 0));
  const van = line.vehicle ?? 'truck';
  const take = async () => { if (!isBusy && await run('take', (key) => takeOrder(order.id, key)) !== undefined) void reloadLines(); };
  return (
    <section className="order-page">
      <h2>{goodsOf(order)}</h2>
      <p className="order-sum"><strong>{money(order.pay)}</strong> when all of it is delivered, {money(order.pay / order.loads)} for each load</p>
      <ol className="order-way">
        <li><Icon name="warehouse" /><span>{at(order.fromPlace)}</span></li>
        <li className="is-leg"><Icon name={van === 'van' ? 'van' : 'trucks'} /><span>Own or hired {van}s</span></li>
        <li><Icon name={kindOf[line.kind].icon} /><span>{from?.name}</span></li>
        <li className="is-leg"><Icon name={kindOf[line.kind].icon} /><span>Your {low}, {kilometres(line.meters)}</span></li>
        <li><Icon name={kindOf[line.kind].icon} /><span>{to?.name}</span></li>
        <li className="is-leg"><Icon name={van === 'van' ? 'van' : 'trucks'} /><span>Own or hired {van}s</span></li>
        <li><Icon name="warehouse" /><span>{at(order.toPlace)}</span></li>
      </ol>
      <dl className="load">
        <dt>Time to deliver</dt><dd>{duration(order.dueMs)}, after you take it</dd>
        <dt>Open for</dt><dd>{duration(order.expiresAt - now)}</dd>
        {most > 0 && order.loads > most && <><dt>{name}</dt><dd>It has {most} places, so this order needs more than one trip.</dd></>}
      </dl>
      <div className="buttons">
        {line.carriers.length > 0
          ? <button type="button" className="action" aria-disabled={isBusy} onClick={() => void take()}>{isBusy ? 'One moment…' : 'Take this order'}</button>
          : <Link to={{ panel: 'trucks', isDealer: true }} className="action">Get your first {low}</Link>}
      </div>
      <Failed failure={failure} />
    </section>
  );
}

/** Before something is chosen: the help for the first trip, all own orders, and what is over. */
function OrdersPage({ line, taken, fleet, now, low }: { line: Line; taken: readonly LineOrder[]; fleet: Truck[]; now: number; low: string }) {
  const over = line.orders.filter((o) => o.state === 'done' || o.state === 'givenBack');
  const works = line.works ?? [];
  return (
    <>
      <FirstTrip line={line} />
      <h2>{taken.length ? 'Your orders' : 'Choose an order'}</h2>
      {taken.length === 0 && <p className="hint">Choose one from the list. Trucks bring its loads to the {kindOf[line.kind].stop}, your {low} takes them to the other side, and trucks bring them to the customer. It pays when all of its loads are there.</p>}
      {works.length > 0 && <ul className="stays" aria-label="Work on the line">{works.map((w) => <li key={`${w.startsAt}-${w.where}`}>{worksText(w, now)}</li>)}</ul>}
      <ul className="line-list">{taken.map((o) => <OrderCard key={o.id} line={line} order={o} fleet={fleet} now={now} />)}</ul>
      {taken.length > 0 && <NextStep line={line} now={now} />}
      {over.length > 0 && <details className="done-orders"><summary>{plural(over.length, 'finished order')}</summary><ul>{over.map((o) => <DoneLine key={o.id} order={o} />)}</ul></details>}
    </>
  );
}

/** When loads wait beside an own carrier, the way to load it. */
function NextStep({ line, now }: { line: Line; now: number }) {
  const ready = line.carriers.flatMap((c) => {
    if (!c.stop || c.trip) return [];
    const count = countBy(pilesAt(line, c.stop), now);
    return count ? [{ c, count }] : [];
  });
  if (!ready.length) return null;
  return (
    <ul className="next-steps">
      {ready.map(({ c, count }) => (
        <li key={c.id}>
          <span>{plural(count, 'load')} {count === 1 ? 'waits' : 'wait'} beside {nameOf(line.kind, c)}.</span>
          <Link to={{ panel: 'trucks', carrier: c.id, isLoad: true }} className="action">{line.kind === 'plane' ? 'Plan a flight' : `Load ${nameOf(line.kind, c)}`}</Link>
        </li>
      ))}
    </ul>
  );
}

/** The tabs beside "Truck loads" and "Van loads": one for each line on which the company has something. */
export const tabsOf = (lines: Lines | null): Line[] => lines?.lines.filter((l) => l.carriers.length > 0 || l.orders.some((o) => o.state === 'taken') || firstStep(l) === null) ?? [];
