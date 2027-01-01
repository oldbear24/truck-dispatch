import { Failed } from '../Failed';
import { clock, duration, kilometres, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { cancelTrip, type Carrier, type Line } from './api';
import { whereIs } from './carrier';
import { BoatPicture } from './BoatPicture';
import type { Paint } from './look';
import { PlanePicture } from './PlanePicture';
import { countBy, pilesAt, strandedAt } from './store';
import { whyItStands } from './stayWords';
import { TrainPicture } from './TrainPicture';
import { reloadLines } from './useLines';
import { needs } from './waterWords';
import { endedText, isOpenQuestion, kindOf, lowName, nameOf, stopName } from './words';

/** One train: where it is, what it carries, and the next thing to do with it. */
export function CarrierCard({ line, carrier, paint, now, isOnPage = false, hasOrders, onOrders }: { line: Line; carrier: Carrier; paint: Paint; now: number; /** The page is about this one, so its name stands above. */ isOnPage?: boolean; /** The company has taken some that are not finished. */ hasOrders: boolean; /** Shows the open orders. */ onOrders: () => void }) {
  const { run, isBusy, failure } = useDecision(`line-cancel-${carrier.id}`);
  const { low } = kindOf[line.kind];
  const { trip } = carrier;
  const model = line.models.find((m) => m.id === carrier.model);
  const known = new Map(line.orders.flatMap((o) => o.items.map((l) => [l.id, { cargo: o.cargo, isComing: l.state === 'toStop' }] as const)));
  const wagons = trip?.loads.map((id) => known.get(id) ?? { cargo: '', isComing: false }) ?? [];
  const coming = wagons.filter((w) => w.isComing).length;
  const { meters, isMoving, isBack } = whereIs(carrier, line, now);
  const isPlane = line.kind === 'plane';
  const plan = { to: { panel: 'trucks', line: line.id, carrier: carrier.id, isLoad: true }, 'data-choice': `load-${carrier.id}` } as const;
  const isAlternate = carrier.stop !== null && carrier.stop === line.alternate?.id;
  const piles = isAlternate ? line.stops.flatMap((s) => strandedAt(line, carrier.stop!, s.id)) : carrier.stop ? pilesAt(line, carrier.stop) : [];
  const ready = countBy(piles, 0);
  const onRoad = piles.flatMap((p) => p.coming.map((c) => c.at));
  const store = ready > 0 ? `${plural(ready, 'load')} ${ready === 1 ? 'waits' : 'wait'} there` : 'The store there is empty';
  const more = onRoad.length ? `, and ${plural(onRoad.length, 'load')} ${onRoad.length === 1 ? 'comes' : 'come'} until ${clock(Math.max(...onRoad))}` : '';
  const isBusyUntil = carrier.busyUntil && carrier.busyUntil > now ? carrier.busyUntil : null;
  const broken = trip?.emergency;
  const isAway = trip !== null && now >= trip.departsAt;
  const load = trip?.loads.length ? plural(trip.loads.length, 'load') : 'nothing';
  const goesOnAt = broken?.goesOnAt ?? 0;
  const stay = trip?.parts.find((p) => p.startsAt <= now && now < p.endsAt)?.stay;
  const isUnloading = isAway && now >= (trip.parts.at(-1)?.endsAt ?? Infinity);
  /** After a fire, or when the fuel for waiting is used up, a plane goes somewhere else. */
  const goal = trip ? trip.endsAt ?? trip.to : null;
  const cancel = async () => {
    if (await run(trip!.id, (key) => cancelTrip(carrier.id, key)) !== undefined) void reloadLines();
  };
  return (
    <li className="line-card carrier-card">
      <div className="carrier-head">
        <div>
          {!isOnPage && <h3><Link to={{ panel: 'trucks', line: line.id, carrier: carrier.id }} data-choice={`carrier-${carrier.id}`}>{nameOf(line.kind, carrier)}</Link></h3>}
          {!trip && <p>Stands at {stopName(line, carrier.stop)}. {carrier.last?.why && `${endedText(carrier.last, line)} `}{store}{more}.{isBusyUntil && ` It is being repaired until ${clock(isBusyUntil)}.`}</p>}
          {trip && !isAway && <p>Leaves {stopName(line, trip.from)} at <b>{clock(trip.departsAt)}</b>, in {duration(trip.departsAt - now)}, with {load}. It is at {stopName(line, trip.to)} at {clock(trip.arrivesAt)}.{coming > 0 && ` ${coming} of the loads ${coming === 1 ? 'is' : 'are'} still on ${coming === 1 ? 'its' : 'their'} way to the ${low}.`}</p>}
          {trip && isUnloading && <p>Is at {stopName(line, goal)} and is being unloaded. You can load it again from <b>{clock(trip.arrivesAt)}</b>.</p>}
          {trip && isAway && !isUnloading && (trip.hold?.kind === 'shallow'
            ? <p>Lies near {line.water?.shallow.name}, because the water is too low for it. A second boat takes over what is too much. It goes on at <b>{clock(trip.hold.until)}</b>, and is at {stopName(line, trip.to)} at {clock(trip.arrivesAt)}.</p>
            : trip.hold
            ? <p>Circles over {stopName(line, trip.to)} with {load}, because there is {trip.hold.kind === 'fog' ? 'fog' : 'a thunderstorm'}. Its fuel for waiting lasts until <b>{clock(trip.hold.until)}</b>. If the weather is not better by then, it lands at {line.alternate?.name ?? 'another airport'}.</p>
            : <p>{goal === trip.to ? 'On its way' : 'Flies'} to {stopName(line, goal)} with {load}{goal !== trip.to && `, and not to ${stopName(line, trip.to)}`}. {isOpenQuestion(broken) ? 'It needs your decision.' : <>It is there at <b>{clock(trip.arrivesAt)}</b>, in {duration(trip.arrivesAt - now)}.{stay && ` ${whyItStands(stay)}.`}{!isPlane && !isMoving && goesOnAt > now && ` It stands still until ${clock(goesOnAt)}.`}</>}</p>)}
        </div>
        <div className="buttons">
          {!trip && !isBusyUntil && ready + onRoad.length > 0 && <Link {...plan} className="action">{isPlane ? 'Plan a flight' : `Load ${lowName(line.kind, carrier)}`}</Link>}
          {!trip && !hasOrders && <button type="button" className="action" onClick={onOrders}>Take an order</button>}
          {trip && !isAway && <button type="button" className="plain" aria-disabled={isBusy} onClick={() => { if (!isBusy) void cancel(); }}>{isBusy ? 'One moment…' : `Cancel this trip, ${money(trip.cost)} back`}</button>}
          <Link to={{ panel: 'map', carrier: carrier.id }} className="plain">Show on the map</Link>
          <Link to={{ panel: 'map', carrier: carrier.id, isRide: true }} className="plain">Ride along</Link>
          {!trip && !isBusyUntil && ready + onRoad.length === 0 && <Link {...plan} className="quiet">{isPlane ? 'Fly empty' : line.kind === 'boat' ? 'Go empty' : 'Drive empty'}</Link>}
        </div>
      </div>
      <Failed failure={failure} />
      {line.kind === 'train' && <TrainPicture paint={paint} loads={wagons} wagons={model?.maxLoads ?? 0} />}
      {line.water && model?.water && <BoatPicture paint={paint} loads={wagons} places={model.maxLoads} needsCm={needs(trip?.tonnes ?? 0, model.water)} levelCm={line.water.today.cm} />}
      {isPlane && <PlanePicture paint={paint} loads={wagons} places={model?.maxLoads ?? 0} tank={(trip?.fuelKg ?? 0) / (model?.air?.tankKg ?? 1)} isFlying={isAway && !isUnloading} />}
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
