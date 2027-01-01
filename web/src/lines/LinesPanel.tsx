import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { Address } from '../address';
import type { Truck } from '../api';
import { useNames } from '../cities';
import { kilometres, plural } from '../format';
import type { Text } from '../happenings';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import type { Line, LineOrder, Lines, LineStop } from './api';
import { BoatPlan } from './BoatPlan';
import { Broken } from './Broken';
import { BuyCarrier } from './BuyCarrier';
import { CarrierCard } from './CarrierCard';
import { CarrierCare } from './CarrierCare';
import { CarrierBook, CarrierDiary } from './CarrierDiary';
import { CarrierPage } from './CarrierPage';
import { CarrierStudio } from './CarrierStudio';
import { FirstTrip } from './FirstTrip';
import { FlightPlan } from './FlightPlan';
import './lines.css';
import { LoadTrain } from './LoadTrain';
import { type Colours, dressOf, paintOfCarrier } from './look';
import { CrewPage } from './CrewPage';
import { unread } from './crewWords';
import { DoneLine, Offer, OrderCard } from './Order';
import { rowsOf } from './store';
import { worksText } from './stayWords';
import { useCrew } from './useCrew';
import { reloadLines } from './useLines';
import { hasDealer, kindOf, linesName, nameOf, questions, stateText, usualOf } from './words';

interface Props { address: Address; lines: Lines; company: Colours; fleet: Truck[]; balance: number | null; now: number; /** The hour of the game day at a moment, from 0 to 24. */ hourAt: (at: number) => number; /** A short message about what has just happened. */ onSay: (text: Text) => void }

/** The own trains, later also planes and boats: what the company does between two stops. */
export function LinesPanel({ address, lines, company, fleet, balance, now, hourAt, onSay }: Props) {
  // A carrier is found by its number. The word in the address is only for the reader.
  const line = lines.lines.find((l) => l.carriers.some((c) => c.id === address.carrier)) ?? lines.lines.find((l) => l.id === address.line) ?? lines.lines[0];
  const chosen = line?.carriers.find((c) => c.id === address.carrier);
  // An older server knows no crew.
  const isCrew = address.panel === 'people' && line?.carriers.some((c) => c.crew);
  // An older server knows neither what it has done nor how its parts are.
  const hasPage = chosen && ((address.isDiary && chosen.look) || (address.isBook && chosen.parts));
  // Only a train that stands at a stop can be loaded. Otherwise, its own page says what it does.
  const carrier = address.isLoad && chosen?.trip === null ? chosen : undefined;
  const onPlanned = () => { void reloadLines(); leave({ panel: 'freight', line: line?.id }); };
  const dress = chosen && dressOf(chosen);
  const paint = chosen && line ? paintOfCarrier(line, chosen, company) : company;
  if (line && chosen && dress && address.isLook) {
    return <CarrierStudio key={chosen.id} line={line} carrier={chosen} dress={dress} company={company} balance={balance} onDone={() => { void reloadLines(); leave({ panel: 'trucks', line: line.id, carrier: chosen.id }); }} />;
  }
  if (line && chosen?.parts && address.isCare) return <CarrierCare key={chosen.id} line={line} carrier={chosen} company={company} balance={balance} />;
  return (
    <section className="panel lines-panel" aria-label={linesName(lines.lines)} data-panel={address.panel} tabIndex={-1}>
      <div className="lines-page">
        {questions(lines.lines).map((q) => <Broken key={`${q.carrier.id}-${q.emergency.at}`} {...q} now={now} />)}
        {line && carrier && (
          <div className="load-page" tabIndex={-1}>
            <Link to={{ panel: 'trucks', line: line.id, carrier: carrier.id }} className="quiet with-icon"><Icon name="back" />{nameOf(line.kind, carrier)}</Link>
            {line.kind === 'plane'
              ? <FlightPlan key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={onPlanned} />
              : line.kind === 'boat' ? <BoatPlan key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={onPlanned} />
              : <LoadTrain key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} hourAt={hourAt} onPlanned={onPlanned} />}
          </div>
        )}
        {line && !carrier && chosen && hasPage && (address.isDiary ? <CarrierDiary key={chosen.id} line={line} carrier={chosen} company={company} /> : <CarrierBook key={chosen.id} line={line} carrier={chosen} />)}
        {line && !carrier && chosen && !hasPage && <CarrierPage key={chosen.id} line={line} carrier={chosen} company={company} balance={balance} now={now} onSay={onSay} />}
        {line && isCrew && <CrewPage key={line.id} line={line} balance={balance} now={now} />}
        {line && !chosen && !isCrew && <LinePage lines={lines.lines} line={line} company={company} fleet={fleet} balance={balance} now={now} />}
      </div>
    </section>
  );
}

function LinePage({ lines, line, company, fleet, balance, now }: { lines: readonly Line[]; line: Line } & Omit<Props, 'address' | 'lines' | 'hourAt' | 'onSay'>) {
  const names = useNames();
  const [isBuying, setBuying] = useState(false);
  const sells = hasDealer(line);
  const { name, low, model } = kindOf[line.kind];
  const offers = useRef<HTMLDivElement>(null);
  const { crew } = useCrew();
  const news = unread(crew, line);
  const works = line.works ?? [];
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
            <Link key={l.id} to={{ panel: 'freight', line: l.id }} aria-current={l === line ? 'page' : undefined}>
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
      {works.length > 0 && <ul className="stays" aria-label="Work on the line">{works.map((w) => <li key={`${w.startsAt}-${w.where}`}>{worksText(w, now)}</li>)}</ul>}
      <FirstTrip line={line} />
      {line.carriers.length === 0 ? <BuyCarrier line={line} balance={balance} paint={paintOfCarrier(line, {}, company)} isFirst /> : (
        <section aria-label={`Your ${low}s`}>
          <div className="line-head">
            <h3>Your {line.carriers.length === 1 ? low : `${low}s`}</h3>
            {line.carriers.some((c) => c.crew) && <Link to={{ panel: 'people', line: line.id }} className="plain with-icon" data-choice="crew"><Icon name="people" />Your people{news > 0 && `, ${plural(news, 'new message')}`}</Link>}
            {sells && <Link to={{ panel: 'trucks', isDealer: true, model: usualOf(line).id }} className="plain with-icon" data-choice="dealer"><Icon name="in" />Get another {model}</Link>}
            {!sells && !isBuying && <button type="button" className="plain with-icon" onClick={() => setBuying(true)}><Icon name="in" />Buy another {model}</button>}
          </div>
          {isBuying && <BuyCarrier line={line} balance={balance} paint={paintOfCarrier(line, {}, company)} onClose={() => setBuying(false)} />}
          <ul className="line-list">{line.carriers.map((c) => <CarrierCard key={c.id} line={line} carrier={c} paint={paintOfCarrier(line, c, company)} now={now} hasOrders={taken.length > 0} onOrders={showOffers} />)}</ul>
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
