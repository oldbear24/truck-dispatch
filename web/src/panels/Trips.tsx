import { useRef } from 'react';
import { type DriverMessage, type Truck, type TripReport, type TripSummary, getTrip, getTrips } from '../api';
import { useNames } from '../cities';
import { FilmLinks } from '../film/FilmLinks';
import { duration, exactMoney, money, past, roundChange } from '../format';
import { goodsText, whyLoss } from '../freight';
import { stopText } from '../road/stops';
import { Steps } from '../trailers/Steps';
import { ReportFuel } from '../fuel/ReportFuel';
import { useLoaded } from '../hooks/useLoaded';
import { mainMeters } from '../legs';
import { Link } from '../Link';
import { laneText, tripEnds } from '../names';
import { withChecks } from '../road/avoided';
import { Icon } from '../Icon';
import { OnTheWay } from '../road/OnTheWay';
import { RecordBook } from '../records/RecordBook';
import { loadText } from '../text';
import { heavyText, trailerName } from '../trailers/words';
import { TruckSign, VehicleName } from '../TruckSign';
import { Far } from '../ferry/Far';
import { Breakdown, isAnytime, resultName } from './Money';
import { Approach, Ends } from './Places';
import { Split } from './Split';
import { Tachograph } from './Tachograph';
import { Trouble } from './Trouble';

interface Props {
  /** Of the drivers. They know why a truck has taken another road. */
  messages: DriverMessage[] | null;
  fleet: Truck[];
  /** The trip in the address. A large screen shows the latest one until the player chooses. */
  chosen?: number;
  /** The record book is open instead of a trip. */
  isRecords: boolean;
  isPhone: boolean;
  /** From the live connection. A change means that a trip may have ended. */
  balance: number | null;
  speed: number;
}

/** The finished trips, and the report of each. */
export function Trips({ messages, fleet, chosen, isRecords, isPhone, balance, speed }: Props) {
  const { data, error, reload } = useLoaded(getTrips, balance);
  const known = useRef<number | null>(null);
  if (data) known.current ??= Math.max(0, ...data.map((t) => t.id));
  const shown = isRecords ? undefined : chosen ?? (isPhone ? undefined : data?.[0]?.id);
  const list = (
    <>
      {error && <Trouble what="The list" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Loading your trips…</p>}
      {data && data.length > 0 && <FilmLinks trigger={balance} isRecords={isRecords} />}
      {data?.length === 0 && <p className="hint">No finished trips yet. Each one appears here with a report about its costs and its result.</p>}
      {data && (
        <ol className="trips">
          {data.map((t) => <li key={t.id} className={t.id > known.current! ? 'is-new' : undefined}><TripLine trip={t} isChosen={t.id === shown} /></li>)}
        </ol>
      )}
      {data && data.length >= 50 && <p className="hint">Only the latest 50 trips are shown.</p>}
    </>
  );
  return (
    <Split id="trips" list={list} about={isRecords ? 'Record book' : 'Trip report'} isChosen={isRecords || chosen !== undefined} back="All trips">
      {isRecords && <RecordBook trigger={balance} />}
      {shown !== undefined && <Report key={shown} id={shown} speed={speed} messages={messages} fleet={fleet} />}
    </Split>
  );
}

export function TripLine({ trip: t, isChosen = false }: { trip: TripSummary; isChosen?: boolean }) {
  const names = useNames();
  return (
    <Link to={{ panel: 'trips', trip: t.id }} data-choice={`trip-${t.id}`} aria-current={isChosen || undefined}>
      <TruckSign number={t.truckNumber} type={t.truckType} />
      <span className="lane">{laneText(names, t)}</span>
      <span className={t.profit < 0 ? 'amount is-bad' : 'amount'}>{roundChange(t.profit)}</span>
      <span className="more"><span><VehicleName vehicle={{ type: t.truckType, name: t.truckName }} />: {loadText(t)}</span> <span>{t.stopped ? <b className="late">{t.stopped.choice === 'giveUp' ? 'Load given up' : 'Stopped'}</b> : t.late && <b className="late">Late</b>} {past(t.arrivedAt)}</span></span>
    </Link>
  );
}

function Report({ id, speed, messages, fleet }: { id: number } & Pick<Props, 'speed' | 'messages' | 'fleet'>) {
  const { data, error, reload } = useLoaded(() => getTrip(id), id, true);
  const truckId = fleet.find((t) => t.number === data?.truckNumber)?.id;
  return (
    <div className="scroll">
      {error && !data && <Trouble what="The report" isOld={false} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Loading the report…</p>}
      {data && <Result trip={truckId === undefined ? data : { ...data, segments: withChecks(data.segments, { truckId, departedAt: data.departedAt, arrivedAt: data.arrivedAt }, messages) }} speed={speed} />}
    </div>
  );
}

/** What happened on a trip, and why it made or lost money. */
function Result({ trip: t, speed }: { trip: TripReport; speed: number }) {
  const names = useNames();
  const ends = tripEnds(names, t);
  const loss = t.gaveUp ? null : whyLoss(t);
  return (
    <div className="plan">
      <div className="plan-head">
        <div className="sign">
          <h2>{t.gaveUp ? names.city(t.to) : t.stopped ? `On the way to ${ends.to.name}` : ends.to.name}</h2>
          <Far meters={t.stopped ? t.meters : mainMeters(t.legs)} hasFerry={!!t.ferries?.length} />
          <p className="detail">from {ends.from.name}, with {t.truckName}, {t.truckType} {t.truckNumber}</p>
        </div>
        <p className={t.profit < 0 ? 'total is-bad' : 'total'}><small>{resultName(t.profit)}</small>{exactMoney(t.profit)}</p>
        {loss && <p className="notice">{loss}</p>}
      </div>
      <div className="plan-facts">
        <Breakdown caption={t.reward === null ? 'What this trip cost' : 'What this trip earned'} reward={t.reward} penalty={t.penalty} gaveUp={t.gaveUp?.penalty} costs={t.costs} profit={t.profit} />
        {t.fetched ? <Steps quote={{ ...t, trailer: null }} load={t.cargo === null ? null : { cargo: t.cargo, tonnes: t.tonnes ?? 0 }} kind={t.fetched} /> : <Approach legs={t.legs}>The load waited there, and nobody paid for this short drive.</Approach>}
        <OnTheWay {...t} speed={speed} isOver />
        {t.gaveUp && <p className="on-the-way"><Icon name="parking" /><span>You gave up the load to {names.city(t.gaveUp.to)}: {goodsText(t.gaveUp.cargo, t.gaveUp.tonnes)}. It would have paid {money(t.gaveUp.reward)}.</span></p>}
        {t.stopped && !t.gaveUp && <p className="on-the-way"><Icon name="parking" /><span>You stopped this trip {t.stopped.stop ? `at ${stopText(t.stopped.stop)}` : `in ${names.city(t.stopped.city)}`}.</span></p>}
        {t.serviceTrucks?.map((s, i) => <p key={i} className="on-the-way"><Icon name="wrench" /><span>{s.kind === 'own' ? `${s.name} came from your yard to help.` : `${s.name} of ${s.companyName} came to help.`}</span></p>)}
        {t.late && <p className="hint">Customers count a delay in game hours.</p>}
      </div>
      <div className="plan-side">
        <dl className="load">
          <dt>Cargo</dt><dd>{t.gaveUp ? goodsText(t.gaveUp.cargo, t.gaveUp.tonnes) : loadText(t)}</dd>
          {!!t.tooHeavy && <><dt>Weight at the start</dt><dd>{heavyText(t.tooHeavy)}</dd></>}
          {t.trailer && t.trailer !== 'curtain' && <><dt>Trailer</dt><dd>{trailerName[t.trailer]}</dd></>}
          {t.stopped ? <><dt>Stopped at</dt><dd>{t.stopped.stop ? stopText(t.stopped.stop) : names.city(t.stopped.city)}</dd>{t.gaveUp && <><dt>Load brought to</dt><dd>{names.city(t.to)}</dd></>}</> : <Ends legs={t.legs} />}
          <dt>Left</dt><dd>{past(t.departedAt)}</dd>
          <dt>Arrived</dt><dd>{past(t.arrivedAt)}</dd>
          {t.dueAt !== null && <><dt>Deliver by</dt><dd>{isAnytime(t.dueAt, t.arrivedAt) ? 'No hurry' : past(t.dueAt)}</dd></>}
          {t.dueAt !== null && (t.late
            ? <><dt>Late by</dt><dd className="is-bad">{duration(t.lateBy / speed)}, in the game {duration(t.lateBy)}</dd></>
            : <><dt>Delivery</dt><dd>On time</dd></>)}
        </dl>
        {t.fuel && <ReportFuel fuel={t.fuel} />}
        <Tachograph segments={t.segments} legs={t.legs} fuel={t.fuel} speed={speed} />
      </div>
    </div>
  );
}
