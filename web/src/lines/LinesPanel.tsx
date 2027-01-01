import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { Address } from '../address';
import type { Truck } from '../api';
import { useNames } from '../cities';
import { kilometres, plural } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import type { Line, LineOrder, Lines, LineStop } from './api';
import { BoatPlan } from './BoatPlan';
import { Broken } from './Broken';
import { BuyCarrier } from './BuyCarrier';
import { CarrierCard } from './CarrierCard';
import { CarrierPage } from './CarrierPage';
import { FirstTrip } from './FirstTrip';
import { FlightPlan } from './FlightPlan';
import './lines.css';
import { LoadTrain } from './LoadTrain';
import { DoneLine, Offer, OrderCard } from './Order';
import { rowsOf } from './store';
import { reloadLines } from './useLines';
import { kindOf, linesName, questions, stateText } from './words';

interface Props { address: Address; lines: Lines; /** The name of the own one. */ company: string; fleet: Truck[]; balance: number | null; paint: string; now: number }

/** The own trains, later also planes and boats: what the company does between two stops. */
export function LinesPanel({ address, lines, company, fleet, balance, paint, now }: Props) {
  const line = lines.lines.find((l) => l.id === address.line) ?? lines.lines[0];
  const chosen = line?.carriers.find((c) => c.id === address.carrier);
  // Only a train that stands at a stop can be loaded. Otherwise, its own page says what it does.
  const carrier = address.isLoad && chosen?.trip === null ? chosen : undefined;
  const onPlanned = () => { void reloadLines(); leave({ panel: 'lines', line: line?.id }); };
  return (
    <section className="panel lines-panel" aria-label={linesName(lines.lines)} data-panel="lines" tabIndex={-1}>
      <div className="lines-page">
        {questions(lines.lines).map((q) => <Broken key={`${q.carrier.id}-${q.emergency.at}`} {...q} now={now} />)}
        {line && carrier && (
          <div className="load-page" tabIndex={-1}>
            <Link to={{ panel: 'lines', line: line.id, carrier: carrier.id }} className="quiet with-icon"><Icon name="back" />{kindOf[line.kind].name} {carrier.number}</Link>
            {line.kind === 'plane'
              ? <FlightPlan key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={onPlanned} />
              : line.kind === 'boat' ? <BoatPlan key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={onPlanned} />
              : <LoadTrain key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={onPlanned} />}
          </div>
        )}
        {line && !carrier && chosen && <CarrierPage key={chosen.id} line={line} carrier={chosen} company={company} paint={paint} now={now} />}
        {line && !chosen && <LinePage lines={lines.lines} line={line} fleet={fleet} balance={balance} paint={paint} now={now} />}
      </div>
    </section>
  );
}

function LinePage({ lines, line, fleet, balance, paint, now }: { lines: readonly Line[]; line: Line } & Omit<Props, 'address' | 'lines' | 'company'>) {
  const names = useNames();
  const [isBuying, setBuying] = useState(false);
  const { name, low, model } = kindOf[line.kind];
  const offers = useRef<HTMLDivElement>(null);
  const onTake = useStill(offers, line.orders);
  const showOffers = () => {
    offers.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    offers.current?.querySelector<HTMLElement>('.offer-line button')?.focus({ preventScroll: true });
  };
  const taken = line.orders.filter((o) => o.state === 'taken').sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  const over = line.orders.filter((o) => o.state === 'done' || o.state === 'givenBack');
  return (
    <>
      {lines.length > 1 && (
        <nav className="line-tabs" aria-label="Trains and planes">
          {lines.map((l) => (
            <Link key={l.id} to={{ panel: 'lines', line: l.id }} aria-current={l === line ? 'page' : undefined}>
              <Icon name={kindOf[l.kind].icon} />
              <span><b>{kindOf[l.kind].name}</b><small>{names.city(l.stops[0].city)} to {names.city(l.stops[1].city)}{`, ${stateText(l)}`}</small></span>
            </Link>
          ))}
        </nav>
      )}
      <header>
        <h2>{name} from {names.city(line.stops[0].city)} to {names.city(line.stops[1].city)} and back</h2>
        <p className="hint">{line.stops[0].name} and {line.stops[1].name}, {kilometres(line.meters)}.</p>
      </header>
      <FirstTrip line={line} />
      {line.carriers.length === 0 ? <BuyCarrier line={line} balance={balance} paint={paint} isFirst /> : (
        <section aria-label={`Your ${low}s`}>
          <div className="line-head">
            <h3>Your {line.carriers.length === 1 ? low : `${low}s`}</h3>
            {!isBuying && <button type="button" className="plain with-icon" onClick={() => setBuying(true)}><Icon name="in" />Buy another {model}</button>}
          </div>
          {isBuying && <BuyCarrier line={line} balance={balance} paint={paint} onClose={() => setBuying(false)} />}
          <ul className="line-list">{line.carriers.map((c) => <CarrierCard key={c.id} line={line} carrier={c} paint={paint} now={now} hasOrders={taken.length > 0} onOrders={showOffers} />)}</ul>
        </section>
      )}
      <section aria-label="Your orders">
        <h3>Your orders</h3>
        {taken.length === 0 && <p className="hint">You have none. Take one below. It pays when all of its loads are at the customer.</p>}
        <ul className="line-list">{taken.map((o) => <OrderCard key={o.id} line={line} order={o} fleet={fleet} now={now} />)}</ul>
        {over.length > 0 && <details className="done-orders"><summary>{plural(over.length, 'finished order')}</summary><ul>{over.map((o) => <DoneLine key={o.id} order={o} />)}</ul></details>}
      </section>
      <div className="offers-of-stops" ref={offers}>
        {line.stops.map((s, i) => <Offers key={s.id} line={line} stop={s} other={line.stops[1 - i]!} now={now} onTake={onTake} />)}
      </div>
    </>
  );
}

/** The open orders at one stop. */
function Offers({ line, stop, other, now, onTake }: { line: Line; stop: LineStop; other: LineStop; now: number; onTake: () => void }) {
  const names = useNames();
  const [rows, setRows] = useState<readonly LineOrder[]>([]);
  const next = rowsOf(rows, line, stop.id);
  if (next !== rows) setRows(next);
  return (
    // As soon as the mouse is somewhere else, what was taken can go.
    <section aria-label={`Orders from ${names.city(stop.city)}`} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setRows(next.filter((o) => line.offers.some((x) => x.id === o.id))); }}>
      <h3>From {names.city(stop.city)} to {names.city(other.city)}</h3>
      {next.length === 0 && <p className="hint">There is no order at the moment. New ones come all day.</p>}
      <ul>{next.map((o) => <Offer key={o.id} order={o} isTaken={!line.offers.some((x) => x.id === o.id)} now={now} onTake={onTake} />)}</ul>
    </section>
  );
}

/** A taken order gets its card above the offers. They stay where they are on the screen then, or the next click would hit something else. */
function useStill(box: RefObject<HTMLElement | null>, orders: readonly LineOrder[]) {
  const before = useRef<{ top: number; at: number } | null>(null);
  useLayoutEffect(() => {
    const [now, panel] = [box.current?.offsetTop ?? 0, box.current?.closest('.lines-panel')];
    if (!before.current || !panel || now === before.current.top) return;
    // If the order did not come, something else has moved them much later.
    if (Date.now() - before.current.at < 10_000) panel.scrollTop += now - before.current.top;
    before.current = null;
  }, [orders]);
  return () => { before.current = box.current && { top: box.current.offsetTop, at: Date.now() }; };
}
