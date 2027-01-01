import { useNames } from '../cities';
import { kilometres, plural } from '../format';
import { cargoName } from '../freight';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { go } from '../navigation';
import type { Carrier, Line } from './api';
import { paintOf } from './carrier';
import { CarrierCard } from './CarrierCard';
import { CarrierShow } from './CarrierShow';
import { lookOf } from './look';
import { kindOf } from './words';

/** The own page of one train, plane or boat, as each truck has one. */
export function CarrierPage({ line, carrier, company, paint, now }: { line: Line; carrier: Carrier; /** Its name. */ company: string; paint: string; now: number }) {
  const names = useNames();
  const { name, slot } = kindOf[line.kind];
  const model = line.models.find((m) => m.id === carrier.model);
  const aboard = new Set(carrier.trip?.loads);
  const loads = line.orders.map((o) => ({ order: o, count: o.items.filter((l) => aboard.has(l.id)).length })).filter((l) => l.count > 0);
  return (
    <div className="carrier-page">
      <Link to={{ panel: 'lines', line: line.id }} className="quiet with-icon"><Icon name="back" />Back to the line</Link>
      <h2>{name} {carrier.number} <small>{model?.name}</small></h2>
      <div className="carrier-top">
      <ul className="line-list">
        <CarrierCard line={line} carrier={carrier} paint={paint} now={now} isOnPage hasOrders={line.orders.some((o) => o.state === 'taken')} onOrders={() => go({ panel: 'lines', line: line.id })} />
      </ul>
        <CarrierShow look={lookOf(line, carrier, company, paint)} />
      </div>
      <div className="carrier-facts">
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
