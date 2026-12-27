import { clock, duration, exactMoney, kilometres, money } from '../game/format';
import { cargoName, costName, warnings } from '../game/freight';
import { type Fit, fitOf, quoteFor } from '../game/sim';
import { fitText } from '../game/text';
import type { Cost, Freight, Quote, Truck } from '../game/types';
import { cityName } from '../game/world';
import { TruckSign } from '../TruckSign';
import { Tachograph } from './Tachograph';

interface Props {
  freight: Freight;
  /** False when somebody else took the load. */
  isOpen: boolean;
  trucks: Truck[];
  truck: Truck;
  now: number;
  onTruck: (id: number) => void;
  onSend: () => void;
  onDriveEmpty: (city: string) => void;
  onOtherFreight: () => void;
}

/** Everything about one trip before the truck leaves. */
export function Plan({ freight, isOpen, trucks, truck, now, onTruck, onSend, onDriveEmpty, onOtherFreight }: Props) {
  const city = cityName(freight.to);
  const fit = fitOf(truck, freight);
  const quote = fit.kind === 'now' || fit.kind === 'next' ? quoteFor(freight.from, freight.to, fit.kind === 'next' ? fit.from : now, freight) : null;
  const spare = quote && freight.dueAt - quote.arrivesAt;
  return (
    <>
      <div className="sign">
        <h3>{city}</h3>
        <p className="distance">{kilometres(freight.meters)}</p>
        <p className="detail">from {cityName(freight.from)}{quote && `, ${duration(quote.arrivesAt - quote.departsAt)} with all stops`}</p>
      </div>
      {!isOpen ? (
        <div className="empty">
          <p>This load is gone. Another company took it, the offer ran out, or none of your trucks is near any more.</p>
          <button type="button" className="action" onClick={onOtherFreight}>Show other freight</button>
        </div>
      ) : (
        <>
          <fieldset className="choose-truck">
            <legend>Truck</legend>
            {trucks.map((t) => (
              <label key={t.id} data-truck={t.id}>
                <input type="radio" name="truck" className="sr-only" checked={t.id === truck.id} onChange={() => onTruck(t.id)} />
                <TruckSign number={t.number} />
                <span className="sr-only">Truck {t.number}, </span>
                <span>{fitText(fitOf(t, freight), freight)}</span>
              </label>
            ))}
          </fieldset>
          <dl className="load">
            <dt>Cargo</dt>
            <dd>{cargoName(freight.cargo)}, {freight.tonnes} t</dd>
            {quote && <><dt>{fit.kind === 'next' ? 'Leaves' : 'Arrives'}</dt><dd>{clock(fit.kind === 'next' ? quote.departsAt : quote.arrivesAt)}</dd></>}
            <dt>Deliver by</dt>
            <dd>{clock(freight.dueAt)}{spare !== null && <>, {spare < 0 ? <strong className="is-bad">{duration(-spare)} late</strong> : `${duration(spare)} to spare`}</>}</dd>
          </dl>
          {quote && <Breakdown quote={quote} reward={freight.reward} />}
          {quote && <Tachograph segments={quote.segments} />}
          <div className="actions">
            {quote ? (
              <>
                {warnings(quote).map((w) => <p key={w} className="notice">{w}</p>)}
                <div className="result">
                  <p className={quote.profit < 0 ? 'is-bad' : undefined}><span>{quote.profit < 0 ? 'Loss' : 'Profit'}</span>{money(quote.profit)}</p>
                  <button type="button" className="action" onClick={onSend}>{fit.kind === 'next' ? `Book for truck ${truck.number}` : `Send truck ${truck.number}`}</button>
                </div>
              </>
            ) : <Elsewhere fit={fit} truck={truck} freight={freight} now={now} onDriveEmpty={onDriveEmpty} />}
          </div>
        </>
      )}
    </>
  );
}

/** The truck cannot take the load from where it is. */
function Elsewhere({ fit, truck, freight, now, onDriveEmpty }: { fit: Fit; truck: Truck; freight: Freight; now: number; onDriveEmpty: (city: string) => void }) {
  const from = cityName(freight.from);
  if (fit.kind !== 'away') {
    return <p>{truck.next ? `Truck ${truck.number} already has a next load.` : `Truck ${truck.number} drives to ${cityName(truck.trip!.to)}, but this load waits in ${from}.`} Choose another truck.</p>;
  }
  const empty = quoteFor(fit.city, freight.from, now, null);
  return (
    <>
      <p>Truck {truck.number} is in {cityName(fit.city)}. It has to drive to {from} first, without pay, and arrives there on {clock(empty.arrivesAt)}.</p>
      <div className="result">
        <p className="is-bad"><span>Costs</span>{money(-empty.profit)}</p>
        <button type="button" className="action" onClick={() => onDriveEmpty(freight.from)}>Drive empty to {from}</button>
      </div>
    </>
  );
}

/** Everything a trip earns and costs. The lines add up to the last one. */
function Breakdown({ quote, reward }: { quote: Quote; reward: number }) {
  return (
    <table className="breakdown">
      <caption>What this trip earns</caption>
      <tbody>
        <tr><th scope="row">Freight</th><td>{exactMoney(reward)}</td></tr>
        {quote.penalty > 0 && <tr className="is-bad"><th scope="row">Late penalty</th><td>{exactMoney(-quote.penalty)}</td></tr>}
        {(Object.keys(costName) as Cost[]).map((c) => (
          <tr key={c}><th scope="row">{costName[c]}</th><td>{exactMoney(-quote.costs[c])}</td></tr>
        ))}
      </tbody>
      <tfoot>
        <tr className={quote.profit < 0 ? 'is-bad' : undefined}>
          <th scope="row">{quote.profit < 0 ? 'Loss' : 'Profit'}</th>
          <td>{exactMoney(quote.profit)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
