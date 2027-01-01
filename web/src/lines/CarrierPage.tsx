import { useNames } from '../cities';
import { kilometres, plural } from '../format';
import { cargoName } from '../freight';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { go } from '../navigation';
import { type Carrier, getLineLife, type Line } from './api';
import { paintOf, wagonsOf } from './carrier';
import { CarrierCard } from './CarrierCard';
import { CareShort } from './CareShort';
import { CrewSeats } from './CrewSeats';
import { CarrierDiary, CarrierNumbers, LatestTrips } from './CarrierLife';
import { CarrierShow } from './CarrierShow';
import { type Colours, firstLook, paintOfCarrier } from './look';
import { OwnSign, Sign } from './SignPart';
import { kindOf, nameOf } from './words';

/** The own page of one train, plane or boat, as each truck has one. */
export function CarrierPage({ line, carrier, company, balance, now }: { line: Line; carrier: Carrier; company: Colours; balance: number | null; now: number }) {
  const names = useNames();
  const { name, slot } = kindOf[line.kind];
  const paint = paintOfCarrier(line, carrier, company);
  // Only a server with looks knows what it has done, too.
  const hasBook = carrier.look !== undefined;
  const life = useLoaded(async () => (hasBook ? getLineLife(carrier.id) : null), `${carrier.trip?.id} ${carrier.last?.at} ${line.orders.filter((o) => o.state === 'done').length}`);
  const model = line.models.find((m) => m.id === carrier.model);
  const aboard = new Set(carrier.trip?.loads);
  const loads = line.orders.map((o) => ({ order: o, count: o.items.filter((l) => aboard.has(l.id)).length })).filter((l) => l.count > 0);
  return (
    <div className="carrier-page">
      <Link to={{ panel: 'lines', line: line.id }} className="quiet with-icon"><Icon name="back" />Back to the line</Link>
      <header className="carrier-title">
        <h2>{nameOf(line.kind, carrier)} <small>{[carrier.name && `${name} ${carrier.number}`, model?.name].filter(Boolean).join(', ')}</small></h2>
        {carrier.sign && <Sign text={carrier.sign} />}
        <div className="buttons">
          {line.looks && carrier.look && <Link to={{ panel: 'lines', line: line.id, carrier: carrier.id, isLook: true }} className="plain" data-choice={`look-${carrier.id}`}>Decorate and rename</Link>}
          <OwnSign line={line} carrier={carrier} balance={balance} />
        </div>
      </header>
      <div className="carrier-top">
      <ul className="line-list">
        <CarrierCard line={line} carrier={carrier} paint={paint} now={now} isOnPage hasOrders={line.orders.some((o) => o.state === 'taken')} onOrders={() => go({ panel: 'lines', line: line.id })} />
      </ul>
        <CarrierShow look={firstLook(line, carrier, company, { loads: wagonsOf(carrier, line), cityName: names.city, isToday: true })} />
      </div>
      <div className="carrier-facts">
        <CareShort line={line} carrier={carrier} />
        <CrewSeats line={line} carrier={carrier} now={now} />
        {hasBook && <CarrierNumbers line={line} life={life} />}
        {hasBook && <CarrierDiary line={line} life={life} />}
        {life.data && <LatestTrips line={line} trips={life.data.latest} />}
        {loads.length > 0 && (
          <section className="line-card" aria-label="On board">
            <h3>On board</h3>
            <ul className="aboard">{loads.map(({ order: o, count }) => <li key={o.id}><i className="box" style={{ background: paintOf(o.cargo) }} /><span>{cargoName(o.cargo)}, {plural(count, 'load')} of {o.tonnes} t</span></li>)}</ul>
          </section>
        )}
        {model && (
          <section className="line-card" aria-label="What it can do">
            <h3>What it can do</h3>
            <dl className="load">
              <dt>Line</dt><dd>{names.city(line.stops[0].city)} to {names.city(line.stops[1].city)}, {kilometres(line.meters)}</dd>
              <dt>Places for loads</dt><dd>{line.kind === 'train' ? plural(model.maxLoads, slot) : model.maxLoads}</dd>
              <dt>{model.air ? 'Loads and fuel together' : 'Most weight'}</dt><dd>{(model.air ? Math.round((model.maxTonnes - model.air.emptyTonnes) * 10) / 10 : model.maxTonnes).toLocaleString('en-GB')} t</dd>
              <dt>Speed</dt><dd>{model.slowKmh === model.fastKmh ? `${model.fastKmh} km/h` : `${model.slowKmh} to ${model.fastKmh} km/h`}</dd>
              {model.air && <><dt>Tank</dt><dd>{model.air.tankKg.toLocaleString('en-GB')} kg</dd></>}
            </dl>
          </section>
        )}
      </div>
    </div>
  );
}
