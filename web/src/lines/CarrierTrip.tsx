import { Failed } from '../Failed';
import { clock, duration, kilometres, money, plural } from '../format';
import { cargoName } from '../freight';
import { useDecision } from '../hooks/useDecision';
import { cancelTrip, type Carrier, type Line } from './api';
import { BoatPicture } from './BoatPicture';
import { paintOf, wagonFor, whereIs, lineOf } from './carrier';
import './load.css';
import type { Paint } from './look';
import { PlanePicture } from './PlanePicture';
import { weatherAt } from './seaWords';
import { ShipPicture } from './ShipPicture';
import { goesOnAt, hasCome, isInAir, partNow } from './phase';
import { TrainPicture } from './TrainPicture';
import { reloadLines } from './useLines';
import { CraneNote } from './CraneNote';
import { WagonPart } from './WagonPart';
import { needs } from './waterWords';
import { blockedBy, bringerOf, isOpenQuestion, isWeather, kindOf, stopName } from './words';

/** Only what is not as usual: it waits, it goes somewhere else, or something is still missing. Undefined on a quiet trip. */
export function tripText(line: Line, carrier: Carrier, now: number): string | undefined {
  const { trip } = carrier;
  if (!trip) return undefined;
  const { low } = kindOf[line.kind];
  if (now < trip.departsAt) {
    const items = new Map(line.orders.flatMap((o) => o.items.map((l) => [l.id, l.state] as const)));
    const coming = trip.loads.filter((id) => items.get(id) === 'toStop').length;
    return coming ? `${coming} of the loads ${coming === 1 ? 'is' : 'are'} still on ${coming === 1 ? 'its' : 'their'} way to the ${low}.` : undefined;
  }
  const goal = trip.endsAt ?? trip.to;
  if (hasCome(trip.parts, now)) return `It is at ${stopName(line, goal)} and is being unloaded. You can load it again from ${clock(trip.arrivesAt)}.`;
  if (trip.hold?.kind === 'shallow') return `It lies near ${line.water?.shallow.name}, because the water is too low for it. A second boat takes over what is too much. It goes on at ${clock(trip.hold.until)}.`;
  if (trip.hold) return `It circles over ${stopName(line, trip.to)}, because ${blockedBy(trip.hold.kind)}. Its fuel for waiting lasts until ${clock(trip.hold.until)}. If ${isWeather(trip.hold.kind) ? 'the weather is not better' : 'the runway is not free'} by then, it ${trip.elsewhere === trip.from ? 'flies back to' : 'lands at'} ${trip.elsewhere ? stopName(line, trip.elsewhere) : line.alternate?.name ?? 'another airport'}.`;
  const repairedAt = trip.emergency?.goesOnAt ?? 0;
  const part = partNow(trip.parts, now);
  const until = goesOnAt(trip.parts, now);
  // Why it stands is in its head already
  const waits = (part?.stay || part?.phase === 'anchor') && until ? `${part.phase === 'queue' ? 'It takes off' : 'It goes on'} at ${clock(until)}.` : undefined;
  const words = [
    goal !== trip.to && `It goes to ${stopName(line, goal)}, and not to ${stopName(line, trip.to)}.`,
    isOpenQuestion(trip.emergency) ? 'It needs your decision.' : waits ? waits : line.kind !== 'plane' && repairedAt > now && !whereIs(carrier, line, now).isMoving && `It stands still until ${clock(repairedAt)}.`,
  ].filter(Boolean);
  return words.length ? words.join(' ') : undefined;
}

/** The trip that it does or that is planned, as the page of a truck shows it, and what is on board. */
export function CarrierTripPart({ line, carrier, paint, now }: { line: Line; carrier: Carrier; paint: Paint; now: number }) {
  const { run, isBusy, failure } = useDecision(`line-cancel-${carrier.id}`);
  const { trip } = carrier;
  if (!trip) return null;
  const model = line.models.find((m) => m.id === carrier.model);
  const known = new Map(line.orders.flatMap((o) => o.items.map((l) => [l.id, { cargo: o.cargo, isComing: l.state === 'toStop', kind: wagonFor(o) }] as const)));
  const wagons = trip.loads.map((id) => known.get(id) ?? { cargo: '', isComing: false, kind: undefined });
  const aboard = new Set(trip.loads);
  const loads = line.orders.map((o) => ({ order: o, count: o.items.filter((l) => aboard.has(l.id)).length })).filter((l) => l.count > 0);
  const isPlanned = now < trip.departsAt;
  const goal = trip.endsAt ?? trip.to;
  const text = tripText(line, carrier, now);
  const isOpen = isOpenQuestion(trip.emergency);
  const share = Math.max(0, Math.min(1, (now - trip.departsAt) / Math.max(1, trip.arrivesAt - trip.departsAt)));
  const cancel = async () => {
    if (!isBusy && await run(trip.id, (key) => cancelTrip(carrier.id, key)) !== undefined) void reloadLines();
  };
  return (
    <section className="running" aria-label={isPlanned ? 'Its next trip' : 'Its trip'}>
      <div className="sign">
        <h3>{stopName(line, goal)}</h3>
        <p className="distance">{kilometres(lineOf(line, carrier).meters)}</p>
        <p className="detail">from {stopName(line, trip.from)}, {trip.loads.length ? `with ${plural(trip.loads.length, 'load')}` : 'without a load'}</p>
      </div>
      {!isPlanned && <span className="progress" role="img" aria-label={`${Math.round(share * 100)} percent of the time`}><i style={{ transform: `scaleX(${share})` }} /></span>}
      {text && <p className={isOpen ? 'is-bad' : undefined}>{text}</p>}
      <div className="carrier-drawing">
        {line.kind === 'train' && <TrainPicture paint={paint} loads={wagons} wagons={model?.maxLoads ?? 0} />}
        {line.water && model?.water && <BoatPicture paint={paint} loads={wagons} places={model.maxLoads} needsCm={needs(trip.tonnes, model.water)} levelCm={line.water.today.cm} />}
        {line.kind === 'ship' && <ShipPicture paint={paint} loads={wagons} places={model?.maxLoads ?? 0} waves={(line.sea && weatherAt(line.sea, whereIs(carrier, lineOf(line, carrier), now).meters, now, trip.way === 'sheltered')?.waves) || 0} />}
        {line.kind === 'plane' && <PlanePicture paint={paint} loads={wagons} places={model?.maxLoads ?? 0} tank={(trip.fuelKg ?? 0) / (model?.air?.tankKg ?? 1)} isFlying={!isPlanned && isInAir(trip.parts, now)} />}
      </div>
      <dl className="load">
        {isPlanned && <><dt>Leaves by itself</dt><dd>{clock(trip.departsAt)}, in {duration(trip.departsAt - now)}</dd></>}
        {!isOpen && <><dt>Arrives</dt><dd>{clock(trip.arrivesAt)}{!isPlanned && now < trip.arrivesAt && `, in ${duration(trip.arrivesAt - now)}`}</dd></>}
        <dt>The trip costs</dt><dd>{money(trip.cost)}</dd>
      </dl>
      {loads.length > 0 && <ul className="aboard" aria-label="On board">{loads.map(({ order: o, count }) => <li key={o.id}><i className="box" style={{ background: paintOf(o.cargo) }} /><span>{cargoName(o.cargo)}, {plural(count, 'load')} of {o.tonnes} t</span></li>)}</ul>}
      <WagonPart wagons={trip.wagons} />
      <CraneNote line={line} from={trip.from} own={trip.ownCrane} />
      {trip.goOn && loads.length > 0 && <p className="hint">Hired {bringerOf(line)}s go on with the loads by themselves.</p>}
      {isPlanned && <button type="button" className="plain" aria-disabled={isBusy} onClick={() => void cancel()}>{isBusy ? 'One moment…' : `Cancel this trip, ${money(trip.cost)} back`}</button>}
      <Failed failure={failure} />
    </section>
  );
}
