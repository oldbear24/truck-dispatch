import { useState } from 'react';
import { Failed } from '../Failed';
import { FerryPart } from '../ferry/FerryPart';
import { clock, duration, exactMoney, kilometres, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import { go, leave } from '../navigation';
import { missing } from '../shop/Bill';
import { Trouble } from '../panels/Trouble';
import { type Car, type CarQuote, driveCar, type OwnerCar, turnCar } from './api';
import './car.css';
import { reloadCar } from './useCar';
import { breaksOf, breakText, carState, inAddress, jobName, nextOf, toPlace } from './words';

interface Props {
  own: OwnerCar & { car: Car };
  /** The chosen place, as in the address. */
  to: string | undefined;
  quote: CarQuote | null;
  error: Error | null;
  onAskAgain: () => void;
  balance: number | null;
  now: number;
  /** The map goes along with it while it drives. */
  isFollowing: boolean;
  onFollow: (on: boolean) => void;
  /** Goes so near to where it stands that one can look around there. */
  onLook: () => void;
}

/** Beside the map: where the car shall drive, what that costs, and when it is there. */
export function DrivePanel({ own, to, quote, error, onAskAgain, balance, now, isFollowing, onFollow, onLook }: Props) {
  const { car, job } = own;
  const { trip } = car;
  const { run, isBusy, failure } = useDecision('car-drive');
  const [isFar, setIsFar] = useState(false); // the quote was too old
  const isOld = quote !== null && quote.until <= now;
  const lacks = quote ? missing(quote.cost.sum, balance) : 0;
  const canDrive = quote !== null && quote.why === null && !isOld && balance !== null && lacks === 0;
  const drive = async () => {
    if (!quote || !canDrive) return;
    if (await run([quote.id, quote.cost.sum], (key) => driveCar(quote.id, quote.cost.sum, key)) === undefined) return setIsFar(true);
    await reloadCar();
    go({ panel: 'map', isCar: true });
  };
  const turn = async () => { if (await run(['turn', trip?.id], turnCar) !== undefined) void reloadCar(); };
  const breaks = quote ? breaksOf(quote) : [];
  const goal = job && nextOf(job);
  return (
    <aside className="beside details car-drive" aria-label={`Where ${car.name} drives`} tabIndex={-1}>
      <header>
        <p>{carState(car, now)}</p>
        <h2>{trip ? car.name : 'Where do you want to go?'}</h2>
        <button type="button" className="quiet" title="Close (Escape)" onClick={() => leave({ panel: 'map' })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div className="scroll">
        {trip ? (
          <>
            <dl className="load">
              <dt>There at</dt><dd>{clock(trip.arrivesAt)}, in {duration(Math.max(0, trip.arrivesAt - now))}</dd>
              <dt>Way</dt><dd>{kilometres(trip.meters)}</dd>
            </dl>
            <button type="button" className="plain" aria-pressed={isFollowing} onClick={() => onFollow(!isFollowing)}>{isFollowing ? 'Stop following' : 'Follow'}</button>
            <FerryPart ferries={trip.ferries} income={null} hasLoad={false} now={now} />
            {/* Nobody can turn round on a ship, and the server says no to it behind the sea, too. */}
            {!trip.isBack && !trip.ferries?.some((f) => now >= f.leavesAt) && <><button type="button" className="plain" aria-disabled={isBusy} onClick={() => void turn()}>Turn around</button><p className="hint">Then it drives back {toPlace(trip.from.name)}, and you only pay for what it really drives.</p></>}
            <Failed failure={failure} />
          </>
        ) : !to ? (
          <>
            <p>Tap any place on the map. The small yellow points are sights that you have not seen yet.</p>
            <button type="button" className="plain" onClick={onLook}>Look around here</button>
            {goal && <Link to={{ panel: 'map', isCar: true, to: inAddress(goal) }} className="plain">{`${jobName(job)}: ${toPlace(goal.name)}`}</Link>}
          </>
        ) : error ? <Trouble what="The way" isOld={false} error={error} onRetry={onAskAgain} />
          : !quote ? <p className="hint" role="status">Looking for the way…</p>
          : (
            <>
              <h3>{quote.to.name.replace(/^near /, 'A place near ')}</h3>
              {quote.why !== null ? <p className="notice" role="alert">{quote.why.slice(0, 1).toUpperCase() + quote.why.slice(1)}{/[.!?]$/.test(quote.why) ? '' : '.'} Choose another place.</p> : (
                <>
                  <dl className="load">
                    <dt>Way</dt><dd>{kilometres(quote.meters)}</dd>
                    <dt>There at</dt><dd>{clock(quote.arrivesAt)}, in {duration(Math.max(0, quote.arrivesAt - now))}</dd>
                    {breaks.length > 0 && <><dt>Breaks</dt><dd>{breaks.map((b) => breakText(b)).join(', ')}</dd></>}
                    <dt>Fuel</dt><dd>{quote.litres.toLocaleString('en-GB', { maximumFractionDigits: 1 })} l, {exactMoney(quote.cost.fuel)}</dd>
                    <dt>Upkeep</dt><dd>{exactMoney(quote.cost.wear)}</dd>
                    {!!quote.cost.ferry && <><dt>Ferry</dt><dd>{exactMoney(quote.cost.ferry)}</dd></>}
                  </dl>
                  <FerryPart ferries={quote.ferries} income={null} hasLoad={false} isPlan now={now} />
                  {quote.seen.length > 0 && <p className="new-sight"><Icon name="special" />You see {listText(quote.seen.map((s) => s.name))} there for the first time.</p>}
                  {goal && inAddress(goal) === to && <p className="hint">This is for your small job: {jobName(job)}.</p>}
                </>
              )}
            </>
          )}
      </div>
      {!trip && quote && quote.why === null && (
        <footer>
          {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
          <Failed failure={failure} />
          {isOld || (isFar && failure) ? <button type="button" className="plain" onClick={() => { setIsFar(false); onAskAgain(); }}>Ask for the way again</button>
            : <button type="button" className="action" aria-disabled={isBusy || !canDrive} onClick={() => void drive()}>{isBusy ? 'One moment…' : `Drive there, ${exactMoney(quote.cost.sum)}`}</button>}
        </footer>
      )}
    </aside>
  );
}
