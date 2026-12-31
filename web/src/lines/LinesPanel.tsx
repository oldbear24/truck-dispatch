import { useState } from 'react';
import type { Address } from '../address';
import type { Truck } from '../api';
import { useNames } from '../cities';
import { kilometres, plural } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import type { Line, Lines } from './api';
import { Broken } from './Broken';
import { BuyCarrier } from './BuyCarrier';
import { CarrierCard } from './CarrierCard';
import './lines.css';
import { LoadTrain } from './LoadTrain';
import { DoneLine, Offer, OrderCard } from './Order';
import { reloadLines } from './useLines';
import { kindOf, questions } from './words';

interface Props { address: Address; lines: Lines; fleet: Truck[]; balance: number | null; paint: string; now: number }

/** The own trains, later also planes and boats: what the company does between two stops. */
export function LinesPanel({ address, lines, fleet, balance, paint, now }: Props) {
  const line = lines.lines.find((l) => l.id === address.line) ?? lines.lines[0];
  // Only a train that stands at a stop can be loaded. Everything else is on the page of the line.
  const carrier = line?.carriers.find((c) => c.id === address.carrier && c.trip === null);
  return (
    <section className="panel lines-panel" aria-label="Lines" data-panel="lines" tabIndex={-1}>
      <div className="lines-page">
        {questions(lines.lines).map((q) => <Broken key={`${q.carrier.id}-${q.emergency.at}`} {...q} now={now} />)}
        {line && carrier && (
          <div className="load-page" tabIndex={-1}>
            <Link to={{ panel: 'lines', line: line.id }} className="quiet with-icon"><Icon name="back" />Back to the line</Link>
            <LoadTrain key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={() => { void reloadLines(); leave({ panel: 'lines', line: line.id }); }} />
          </div>
        )}
        {line && !carrier && <LinePage lines={lines.lines} line={line} fleet={fleet} balance={balance} paint={paint} now={now} />}
      </div>
    </section>
  );
}

function LinePage({ lines, line, fleet, balance, paint, now }: { lines: readonly Line[]; line: Line } & Omit<Props, 'address' | 'lines'>) {
  const names = useNames();
  const [isBuying, setBuying] = useState(false);
  const { name, low, model, stop } = kindOf[line.kind];
  const taken = line.orders.filter((o) => o.state === 'taken').sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  const over = line.orders.filter((o) => o.state === 'done' || o.state === 'givenBack');
  return (
    <>
      {lines.length > 1 && <nav className="line-tabs" aria-label="Lines">{lines.map((l) => <Link key={l.id} to={{ panel: 'lines', line: l.id }} className="plain" aria-current={l === line ? 'page' : undefined}>{kindOf[l.kind].name}</Link>)}</nav>}
      <header>
        <h2>{name} from {names.city(line.stops[0].city)} to {names.city(line.stops[1].city)} and back</h2>
        <p className="hint">{line.stops[0].name} and {line.stops[1].name}, {kilometres(line.meters)}. {line.carriers.length === 0 && `First buy a ${model}. Then take orders, let trucks bring their loads to the ${stop}, and load the ${low}.`}</p>
      </header>
      {line.carriers.length === 0 ? <BuyCarrier line={line} balance={balance} /> : (
        <section aria-label={`Your ${low}s`}>
          <ul className="line-list">{line.carriers.map((c) => <CarrierCard key={c.id} line={line} carrier={c} paint={paint} now={now} />)}</ul>
          {isBuying ? <BuyCarrier key={line.carriers.length} line={line} balance={balance} /> : <button type="button" className="quiet" onClick={() => setBuying(true)}>Buy another {model}</button>}
        </section>
      )}
      <section aria-label="Your orders">
        <h3>Your orders</h3>
        {taken.length === 0 && <p className="hint">You have none. Take one below. It pays when all of its loads are at the customer.</p>}
        <ul className="line-list">{taken.map((o) => <OrderCard key={o.id} line={line} order={o} fleet={fleet} now={now} />)}</ul>
        {over.length > 0 && <details className="done-orders"><summary>{plural(over.length, 'finished order')}</summary><ul>{over.map((o) => <DoneLine key={o.id} order={o} />)}</ul></details>}
      </section>
      <div className="offers-of-stops">
        {line.stops.map((s, i) => {
          const offers = line.offers.filter((o) => o.from === s.id);
          return (
            <section key={s.id} aria-label={`Orders from ${names.city(s.city)}`}>
              <h3>From {names.city(s.city)} to {names.city(line.stops[1 - i]!.city)}</h3>
              {offers.length === 0 && <p className="hint">There is no order at the moment. New ones come all day.</p>}
              <ul>{offers.map((o) => <Offer key={o.id} order={o} now={now} />)}</ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
