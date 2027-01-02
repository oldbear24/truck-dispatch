import { useEffect } from 'react';
import { useNames } from '../cities';
import { clock, kilometres, plural } from '../format';
import type { Text } from '../happenings';
import { Link } from '../Link';
import '../shop/shop.css';
import type { Carrier, Line } from './api';
import { Broken } from './Broken';
import { prepareLand } from '../map/land';
import { Gauge } from './Gauge';
import { landBuilding } from './landWords';
import { wagonKindsOf, wagonsOf, whereIs } from './carrier';
import { CareShort, TankPart } from './CareShort';
import { CarrierOwnership } from './CarrierOwnership';
import { CarrierShow } from './CarrierShow';
import { CarrierSign } from './CarrierSign';
import { CarrierTripPart } from './CarrierTrip';
import { CrewSeats } from './CrewSeats';
import { doingOf } from './doing';
import './lines.css';
import { type Colours, firstLook, paintOfCarrier } from './look';
import { OwnSign, Sign } from './SignPart';
import { placeAt, wayOf } from './way';
import { endedText, isOpenQuestion, kindOf, lowName, nameOf } from './words';

/** One train, plane or boat in the same three columns as a truck: the list is beside it, then what it does, and on the right how it looks. */
export function CarrierDetails({ line, carrier, company, balance, now, onSay }: { line: Line; carrier: Carrier; company: Colours; balance: number | null; now: number; onSay: (text: Text) => void }) {
  const names = useNames();
  const { name, slot } = kindOf[line.kind];
  const { trip } = carrier;
  const model = line.models.find((m) => m.id === carrier.model);
  const { state, cargo, next } = doingOf(line, carrier, now);
  // From here, one can ride along with one click. So its land is prepared as soon as somebody stays on this page for a moment.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const way = wayOf(line.points, line.meters);
      prepareLand([0, 25_000, 50_000].map((later) => placeAt(way, whereIs(carrier, line, now + later).meters)));
    }, 700);
    return () => window.clearTimeout(timer);
    // Only once for each, and not with every second.
  }, [carrier.id]);
  const page = { panel: 'trucks', line: line.id, carrier: carrier.id } as const;
  const isBusy = carrier.busyUntil != null && carrier.busyUntil > now;
  // It can always be loaded with what is still on its way to it, or go without anything.
  const isComing = line.orders.some((o) => o.from === carrier.stop && o.items.some((l) => l.state === 'toStop'));
  const canGo = !trip && !isBusy && !next?.to.isLoad;
  // On a phone, the trip comes first, and otherwise the picture.
  const side = (
    <div className="plan-side">
      <section className="its-look" aria-label="Its look">
        <CarrierShow look={firstLook(line, carrier, company, { loads: wagonsOf(carrier, line), wagons: wagonKindsOf(carrier, line), cityName: names.city, isToday: true })} />
        {line.looks && carrier.look && <Link to={{ ...page, isLook: true }} className="plain" data-choice={`look-${carrier.id}`}>Decorate and rename</Link>}
        {carrier.look && <Link to={{ ...page, isDiary: true }} className="plain" data-choice={`diary-${carrier.id}`}>Read its diary</Link>}
        <OwnSign line={line} carrier={carrier} balance={balance} />
      </section>
    </div>
  );
  return (
    <div className="scroll plan carrier-details">
      <div className="plan-head">
        <header className="truck-head">
          <CarrierSign kind={line.kind} number={carrier.number} />
          <div>
            <h2>{nameOf(line.kind, carrier)} <small>{[carrier.name && `${name} ${carrier.number}`, model?.name].filter(Boolean).join(', ')}</small></h2>
            <p>{state}. {cargo}.</p>
            {carrier.sign && <span className="plate-and-flags"><Sign text={carrier.sign} /></span>}
          </div>
          <div className="ways-out">
            <Link to={{ panel: 'map', carrier: carrier.id }} className="plain">Show on the map</Link>
            <Link to={{ panel: 'map', carrier: carrier.id, isRide: true }} className="plain">Ride along</Link>
            {line.water && <Link to={{ panel: 'map', water: line.id, carrier: carrier.id }} className="plain">Water of the river</Link>}
          </div>
        </header>
        {isOpenQuestion(trip?.emergency) && <Broken line={line} carrier={carrier} emergency={trip!.emergency!} now={now} />}
        {!trip && carrier.last?.why && <p className="hint">{endedText(carrier.last, line)}</p>}
        {isBusy && <p className="hint">It is being repaired{carrier.inWorks && ` in your own ${landBuilding(line.kind, 'works').toLowerCase()}`} until {clock(carrier.busyUntil!)}.</p>}
        {(next || canGo) && !isOpenQuestion(trip?.emergency) && (
          <div className="buttons next-step">
            {next && <Link to={next.to} className="action" data-choice={next.to.isLoad ? `load-${carrier.id}` : undefined}>{next.text}</Link>}
            {canGo && <Link to={{ ...page, isLoad: true }} className={isComing ? 'plain' : 'quiet'} data-choice={`load-${carrier.id}`}>{isComing ? `Load ${lowName(line.kind, carrier)}` : line.kind === 'plane' ? 'Fly empty' : line.kind === 'boat' ? 'Go empty' : 'Drive empty'}</Link>}
          </div>
        )}
      </div>
      {!trip && side}
      <div className="plan-facts">
        <CarrierTripPart line={line} carrier={carrier} paint={paintOfCarrier(line, carrier, company)} now={now} />
        <TankPart line={line} carrier={carrier} />
        <CareShort line={line} carrier={carrier} />
        <CrewSeats line={line} carrier={carrier} now={now} />
        {model && (
          <section className="can-do">
            <h3>What it can do</h3>
            <dl className="load">
              <dt>Line</dt><dd>{names.city(line.stops[0].city)} to {names.city(line.stops[1].city)}, {kilometres(line.meters)}</dd>
              <dt>Places for loads</dt><dd>{line.kind === 'train' ? plural(model.maxLoads, slot) : model.maxLoads}</dd>
              <dt>{model.air ? 'Loads and fuel together' : 'Most weight'}</dt><dd>{(model.air ? Math.round((model.maxTonnes - model.air.emptyTonnes) * 10) / 10 : model.maxTonnes).toLocaleString('en-GB')} t</dd>
              <dt>Speed</dt><dd>{model.slowKmh === model.fastKmh ? `${model.fastKmh} km/h` : `${model.slowKmh} to ${model.fastKmh} km/h`}</dd>
            </dl>
            <Gauge line={line} />
          </section>
        )}
        <CarrierOwnership line={line} carrier={carrier} balance={balance} onSay={onSay} />
      </div>
      {trip && side}
    </div>
  );
}
