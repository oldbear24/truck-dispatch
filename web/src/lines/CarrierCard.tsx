import { Failed } from '../Failed';
import { clock, duration, kilometres, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { cancelTrip, type Carrier, type Line } from './api';
import { whereIs } from './carrier';
import { pilesAt, readyBy } from './store';
import { TrainPicture } from './TrainPicture';
import { reloadLines } from './useLines';
import { isOpenQuestion, kindOf, stopName } from './words';

/** One train: where it is, what it carries, and the next thing to do with it. */
export function CarrierCard({ line, carrier, paint, now }: { line: Line; carrier: Carrier; paint: string; now: number }) {
  const { run, isBusy, failure } = useDecision(`line-cancel-${carrier.id}`);
  const { name, low } = kindOf[line.kind];
  const { trip } = carrier;
  const model = line.models.find((m) => m.id === carrier.model);
  const cargo = new Map(line.orders.flatMap((o) => o.items.map((l) => [l.id, o.cargo] as const)));
  const { meters, isMoving, isBack } = whereIs(carrier, line, now);
  const ready = carrier.stop ? readyBy(pilesAt(line, carrier.stop), now) : 0;
  const broken = trip?.emergency;
  const isAway = trip !== null && now >= trip.departsAt;
  const load = trip?.loads.length ? plural(trip.loads.length, 'load') : 'nothing';
  const still = !isAway || isMoving || isOpenQuestion(broken) ? '' : broken?.goesOnAt && broken.goesOnAt > now ? ` It stands still until ${clock(broken.goesOnAt)}.` : ' It is being unloaded.';
  const cancel = async () => {
    if (await run(trip!.id, (key) => cancelTrip(carrier.id, key)) !== undefined) void reloadLines();
  };
  return (
    <li className="line-card carrier-card">
      <div className="carrier-head">
        <div>
          <h3>{name} {carrier.number}</h3>
          {!trip && <p>Stands at {stopName(line, carrier.stop)}. {ready > 0 ? `${plural(ready, 'load')} ${ready === 1 ? 'waits' : 'wait'} there.` : 'The store there is empty.'}</p>}
          {trip && !isAway && <p>Leaves {stopName(line, trip.from)} at <b>{clock(trip.departsAt)}</b>, in {duration(trip.departsAt - now)}, with {load}. It is at {stopName(line, trip.to)} at {clock(trip.arrivesAt)}.</p>}
          {trip && isAway && <p>On its way to {stopName(line, trip.to)} with {load}. {isOpenQuestion(broken) ? 'It has broken down.' : <>It is there at <b>{clock(trip.arrivesAt)}</b>, in {duration(trip.arrivesAt - now)}.{still}</>}</p>}
        </div>
        <div className="buttons">
          {!trip && <Link to={{ panel: 'lines', line: line.id, carrier: carrier.id }} className={ready > 0 ? 'action' : 'plain'} data-choice={`carrier-${carrier.id}`}>{ready > 0 ? `Load ${low} ${carrier.number}` : 'Plan an empty trip'}</Link>}
          {trip && !isAway && <button type="button" className="plain" aria-disabled={isBusy} onClick={() => { if (!isBusy) void cancel(); }}>{isBusy ? 'One moment…' : `Cancel this trip, ${money(trip.cost)} back`}</button>}
          <Link to={{ panel: 'map' }} className="plain">Show the map</Link>
        </div>
      </div>
      <Failed failure={failure} />
      {line.kind === 'train' && <TrainPicture paint={paint} cargos={trip?.loads.map((id) => cargo.get(id) ?? '') ?? []} wagons={model?.maxLoads ?? 0} />}
      {isAway && (
        <div className="way" role="img" aria-label={`It has driven ${kilometres(isBack ? line.meters - meters : meters)} of ${kilometres(line.meters)}`}>
          <span>{line.stops[0].name}</span>
          <div><i style={{ left: `${(meters / line.meters) * 100}%` }} /></div>
          <span>{line.stops[1].name}</span>
        </div>
      )}
    </li>
  );
}
