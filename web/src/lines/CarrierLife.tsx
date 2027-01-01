import { bestText, said } from '../diary/words';
import { duration, kilometres, money, past, plural } from '../format';
import { Trouble } from '../panels/Trouble';
import type { Line, LineLife, LineLifeTrip } from './api';
import { diaryText, wayText } from './lifeWords';
import { stopName } from './words';

interface Loaded { data: LineLife | null; error: Error | null; reload: () => void }
const wasHelped: Readonly<Record<string, string>> = { locomotive: 'broke down', engineFire: 'engine fire', engineTrouble: 'engine trouble' };

const Waiting = ({ data, error, reload }: Loaded) => (
  <>
    {error && <Trouble what="Its book" isOld={data !== null} error={error} onRetry={reload} />}
    {!data && !error && <p className="hint" role="status">Looking into its book…</p>}
  </>
);

/** What it has earned and cost. */
export function CarrierNumbers({ line, life }: { line: Line; life: Loaded }) {
  const { data } = life;
  const left = data ? data.earned - data.spent : 0;
  return (
    <section className="line-card" aria-label="What it brings">
      <h3>What it brings</h3>
      <Waiting {...life} />
      {data && (
        <>
          <p>{wayText(data, line.kind === 'plane')}. {data.loads.toLocaleString('en-GB')} {data.loads === 1 ? 'load' : 'loads'}, {Math.round(data.tonnes).toLocaleString('en-GB')} t.</p>
          <dl className="load">
            <dt>Orders have paid</dt><dd>{money(data.earned)}</dd>
            <dt>It has cost</dt><dd>{money(data.spent)}</dd>
            <dt>Left</dt><dd className={left < 0 ? 'is-bad' : undefined}>{money(left)}</dd>
            {data.expected > 0 && <><dt>Orders that still pay</dt><dd>{money(data.expected)}</dd></>}
            {data.bestMonth && <><dt>Best time</dt><dd>{bestText(data.bestMonth)}</dd></>}
          </dl>
          <p className="hint">Without its price of {money(data.boughtFor)}, and without hired trucks and vans.</p>
        </>
      )}
    </section>
  );
}

const Trip = ({ line, trip }: { line: Line; trip: LineLifeTrip }) => (
  <>
    <b>{stopName(line, trip.from)} to {stopName(line, trip.endsAt)}</b>
    <small>{[past(trip.arrivedAt), trip.loads ? plural(trip.loads, 'load') : 'empty', kilometres(trip.meters), trip.emergency && (wasHelped[trip.emergency] ?? trip.emergency), trip.delayMs >= 60_000 && `${duration(trip.delayMs)} late`].filter(Boolean).join(', ')}</small>
  </>
);

/** The last ten trips, with what each one has brought. */
export function LatestTrips({ line, trips }: { line: Line; trips: readonly LineLifeTrip[] }) {
  if (!trips.length) return null;
  const what = line.kind === 'plane' ? 'flights' : 'trips';
  return (
    <section className="line-card" aria-label={`Its last ${what}`}>
      <h3>Its last {what}</h3>
      <ul className="trips-of-it">{trips.map((t) => <li key={t.id}><span><Trip line={line} trip={t} /></span><span><b className={t.earned < t.cost ? 'is-bad' : undefined}>{money(t.earned - t.cost)}</b><small>{money(t.earned)} less {money(t.cost)}</small></span></li>)}</ul>
    </section>
  );
}

/** What it will remember: the first trip, each 10,000 km, the longest delay. */
export function CarrierDiary({ line, life }: { line: Line; life: Loaded }) {
  const { data } = life;
  return (
    <section className="line-card" aria-label="Its diary">
      <h3>Its diary</h3>
      <Waiting {...life} />
      {data && (
        <>
          <p className="hint">With you since {said(data.since)}.</p>
          <ol className="carrier-diary">{data.diary.toReversed().map((d) => <li key={`${d.kind}-${d.n}-${d.at}`}><b>{diaryText(d)}</b><small>{past(d.at)}</small></li>)}</ol>
          {(data.first || data.heaviest) && (
            <dl className="load">
              {data.first && <><dt>First trip</dt><dd className="diary-trip"><Trip line={line} trip={data.first} /></dd></>}
              {data.heaviest && data.heaviest.tonnes > 0 && <><dt>Heaviest, {Math.round(data.heaviest.tonnes * 10) / 10} t</dt><dd className="diary-trip"><Trip line={line} trip={data.heaviest} /></dd></>}
            </dl>
          )}
        </>
      )}
    </section>
  );
}
