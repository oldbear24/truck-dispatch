import { useEffect, useState } from 'react';
import { type Cost, type Freight, type Order, type Quote, Refused, type Truck, getQuote, newKey, sendTruck } from './api';
import { duration, exactMoney, money } from './format';
import { costName, type Waiting, warnings } from './freight';
import { Load } from './Load';
import { Offers, offerCount } from './Market';
import { Sign } from './Sign';
import { Tachograph } from './Tachograph';
import { useLoaded } from './useLoaded';

interface Props {
  speed: number;
  truck: Truck & { cityId: string };
  order: Order;
  cityName: (id: string) => string;
  /** Offers from here to the same place, for a truck that would drive empty. */
  paid: Freight[];
  /** What waits at the destination. */
  waiting: Waiting | undefined;
  /** Tells the map which route to show. */
  onRoute: (id: number | null) => void;
  onTake: (f: Freight) => void;
  onBack: () => void;
  onFreight: () => void;
  onRefused: () => void;
}

export function Planner({ speed, truck, order, cityName, paid, waiting, onRoute, onTake, onBack, onFreight, onRefused }: Props) {
  const freight = 'freight' in order ? order.freight : null;
  const to = 'freight' in order ? order.freight.to : order.to;
  const city = cityName(to);
  // Refreshed every minute, because a player who waits delivers later.
  const { data: quote, error: noQuote, reload } = useLoaded(() => getQuote(truck.id, order));
  // One key per plan: sending it twice still starts only one trip.
  const [key] = useState(newKey);
  const [notSent, setNotSent] = useState<Error | null>(null);
  const [sending, setSending] = useState(false);
  const error = notSent ?? noQuote;
  const refused = error instanceof Refused;

  const routeId = quote?.routeId ?? null;
  useEffect(() => {
    onRoute(routeId);
    return () => onRoute(null);
  }, [routeId, onRoute]);

  useEffect(() => {
    if (refused) onRefused();
  }, [refused, onRefused]);

  const send = async () => {
    setSending(true);
    setNotSent(null);
    try {
      await sendTruck(truck.id, order, key);
      onFreight();
    } catch (e) {
      setNotSent(e instanceof Error ? e : new Error(String(e)));
      setSending(false);
    }
  };

  const took = quote && duration(quote.arrivesAt - quote.departsAt);
  return (
    <section aria-label={`Trip to ${city}`}>
      <Sign city={city} meters={quote?.meters ?? freight?.meters}
        detail={took ? `${took} with ${freight ? 'loading, breaks and unloading' : 'all breaks'}` : error ? '' : 'Planning the route…'} />
      {freight && quote && <Load cargo={freight.cargo} tonnes={freight.tonnes} dueAt={freight.dueAt} arrivesAt={quote.arrivesAt} />}
      {!freight && waiting && (
        <p className="waiting">{offerCount(waiting.count)} {waiting.count === 1 ? 'waits' : 'wait'} in {city}. The best pays {exactMoney(waiting.best)}/km.</p>
      )}
      {!freight && paid.length > 0 && (
        <>
          <h3>Or get paid for the same trip</h3>
          <Offers offers={paid} cityName={cityName} onTake={onTake} />
        </>
      )}
      {quote && <Breakdown quote={quote} reward={freight?.reward ?? null} />}
      {quote && <Tachograph segments={quote.segments} speed={speed} />}
      <div className="actions is-sticky">
        {error && <p className="notice" role="alert">{error.message}</p>}
        {quote && !refused && warnings(quote, !freight).map((w) => <p key={w} className="notice">{w}</p>)}
        {refused
          ? <button type="button" className="action" onClick={onFreight}>Show freight in {cityName(truck.cityId)}</button>
          : (
            <>
              {quote || !error ? (
                <div className="result">
                  {quote && <p className={quote.profit < 0 ? 'is-bad' : undefined}><span>{resultName(quote)}</span>{money(quote.profit)}</p>}
                  <button type="button" className="action" disabled={!quote || sending} onClick={send}>{freight ? 'Send' : 'Drive empty'} to {city}</button>
                </div>
              ) : <button type="button" className="action" onClick={reload}>Plan again</button>}
              <button type="button" className="quiet" onClick={onBack}>{freight ? 'Other freight' : 'Other cities'}</button>
            </>
          )}
      </div>
    </section>
  );
}

const resultName = (q: Quote) => (q.profit < 0 ? 'Loss' : 'Profit');

/** Everything a trip earns and costs. The lines add up to the last one. */
function Breakdown({ quote, reward }: { quote: Quote; reward: number | null }) {
  return (
    <table className="breakdown">
      <caption>What this trip {reward === null ? 'costs' : 'earns'}</caption>
      <tbody>
        {reward !== null && <tr><th scope="row">Freight</th><td>{exactMoney(reward)}</td></tr>}
        {quote.penalty > 0 && <tr className="is-bad"><th scope="row">Late penalty</th><td>{exactMoney(-quote.penalty)}</td></tr>}
        {(Object.keys(costName) as Cost[]).map((c) => (
          <tr key={c}><th scope="row">{costName[c]}</th><td>{exactMoney(-quote.costs[c])}</td></tr>
        ))}
      </tbody>
      <tfoot>
        <tr className={quote.profit < 0 ? 'is-bad' : undefined}>
          <th scope="row">{resultName(quote)}</th>
          <td>{exactMoney(quote.profit)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
