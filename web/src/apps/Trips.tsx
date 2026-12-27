import { useEffect, useRef } from 'react';
import { type TripReport, type TripSummary, getTrip, getTrips } from '../api';
import { useCityName } from '../cities';
import { duration, exactMoney, kilometres, past, roundChange } from '../format';
import { whyLoss } from '../freight';
import { useLoaded } from '../hooks/useLoaded';
import { loadText } from '../text';
import { TruckSign } from '../TruckSign';
import { Breakdown, resultName } from './Money';
import { Tachograph } from './Tachograph';
import { Trouble } from './Trouble';

interface Props {
  /** The trip whose report is shown, or null for the list. */
  shown: number | null;
  onShow: (trip: number | null) => void;
  /** From the live connection. A change means that a trip may have ended. */
  balance: number | null;
  speed: number;
}

/** The finished trips, and the report of each. */
export function Trips({ shown, onShow, balance, speed }: Props) {
  const { data, error, reload } = useLoaded(getTrips, balance);
  const known = useRef<number | null>(null);
  if (data) known.current ??= Math.max(0, ...data.map((t) => t.id));

  // Back in the list, the keyboard goes on where it was.
  const last = useRef(shown);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (shown === null && last.current !== null) list.current?.querySelector<HTMLElement>(`[data-trip="${last.current}"]`)?.focus();
    last.current = shown;
  }, [shown]);

  if (shown !== null) return <Report key={shown} id={shown} speed={speed} onBack={() => onShow(null)} />;
  return (
    <>
      {error && <Trouble what="The list" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Loading your trips…</p>}
      {data?.length === 0 && <p className="hint">No finished trips yet. Each one appears here with a report about its costs and its result.</p>}
      {data && (
        <ol ref={list} className="trips">
          {data.map((t) => <Line key={t.id} trip={t} isNew={t.id > known.current!} onOpen={() => onShow(t.id)} />)}
        </ol>
      )}
      {data && data.length >= 50 && <p className="hint">Only the latest 50 trips are shown.</p>}
    </>
  );
}

function Line({ trip: t, isNew, onOpen }: { trip: TripSummary; isNew: boolean; onOpen: () => void }) {
  const cityName = useCityName();
  return (
    <li className={isNew ? 'is-new' : undefined}>
      <button type="button" data-trip={t.id} onClick={onOpen}>
        <TruckSign number={t.truckNumber} />
        <span className="lane"><span className="sr-only">Truck {t.truckNumber}, </span>{cityName(t.from)} to {cityName(t.to)}</span>
        <span className={t.profit < 0 ? 'amount is-bad' : 'amount'}>{roundChange(t.profit)}</span>
        <span className="cargo">{loadText(t)}</span>
        <span className="when">{t.late && <b className="late">Late</b>} {past(t.arrivedAt)}</span>
      </button>
    </li>
  );
}

function Report({ id, speed, onBack }: { id: number; speed: number; onBack: () => void }) {
  const { data, error, reload } = useLoaded(() => getTrip(id), id, true);
  const top = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    top.current!.focus({ preventScroll: true });
    top.current!.closest('.window-body')?.scrollTo(0, 0);
  }, []);
  return (
    <>
      <button ref={top} type="button" className="quiet back" onClick={onBack}>All trips</button>
      {error && !data && <Trouble what="The report" isOld={false} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Loading the report…</p>}
      {data && <Result trip={data} speed={speed} />}
    </>
  );
}

/** What happened on a trip, and why it made or lost money. */
function Result({ trip: t, speed }: { trip: TripReport; speed: number }) {
  const cityName = useCityName();
  const loss = whyLoss(t);
  return (
    <>
      <div className="sign">
        <h3>{cityName(t.to)}</h3>
        <p className="distance">{kilometres(t.meters)}</p>
        <p className="detail">from {cityName(t.from)}, truck {t.truckNumber}</p>
      </div>
      <p className={t.profit < 0 ? 'total is-bad' : 'total'}><small>{resultName(t.profit)}</small>{exactMoney(t.profit)}</p>
      {loss && <p className="notice">{loss}</p>}
      <dl className="load">
        <dt>Cargo</dt><dd>{loadText(t)}</dd>
        <dt>Left</dt><dd>{past(t.departedAt)}</dd>
        <dt>Arrived</dt><dd>{past(t.arrivedAt)}</dd>
        {t.dueAt !== null && <><dt>Deliver by</dt><dd>{past(t.dueAt)}</dd></>}
        {t.dueAt !== null && (t.late
          ? <><dt>Late by</dt><dd className="is-bad">{duration(t.lateBy / speed)}, in the game {duration(t.lateBy)}</dd></>
          : <><dt>Delivery</dt><dd>On time</dd></>)}
      </dl>
      <Breakdown caption={t.reward === null ? 'What this trip cost' : 'What this trip earned'} reward={t.reward} penalty={t.penalty} costs={t.costs} profit={t.profit} />
      {t.late && <p className="hint">Customers count a delay in game hours.</p>}
      <Tachograph segments={t.segments} speed={speed} />
    </>
  );
}
