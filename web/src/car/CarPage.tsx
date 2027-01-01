import { useState } from 'react';
import { clock, duration, exactMoney, kilometres, money, roundChange } from '../format';
import { Failed } from '../Failed';
import { CarPicture, type CarLook } from '../garage';
import type { Text } from '../happenings';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { PlateDialog } from '../numbers/PlatePart';
import { SmallPlate } from '../numbers/SmallPlate';
import { Ask } from '../yards/Ask';
import { type Car, type CarJob, giveUpJob, type OwnerCar, sellCar, takeJob, turnCar } from './api';
import './car.css';
import { CarShow } from './CarShow';
import { reloadCar } from './useCar';
import { carName, carState, endText, inAddress, jobName, jobText, nextOf, toPlace } from './words';

export const lookOfCar = ({ model, look, plate }: Pick<Car, 'model' | 'look' | 'plate'>): CarLook => ({ model, main: look.main, second: look.second, plate });
/** One of our own, away from the numbers of the trucks. */
const noTruck = -950;

/** The car in the list of vehicles, below the trucks and vans. */
export function CarRow({ car, now, isChosen = false }: { car: Car; now: number; isChosen?: boolean }) {
  return (
    <li>
      <Link to={{ panel: 'trucks', isCar: true }} className="car-row" data-choice="car" aria-current={isChosen || undefined}>
        <CarPicture car={lookOfCar(car)} width={44} height={32} alt="" />
        <span className="called">{car.name}</span>
        <span className="when">{car.trip ? clock(car.trip.arrivesAt) : 'Ready'}</span>
        <span className="state">{carState(car, now)}</span>
      </Link>
    </li>
  );
}

/** Everything about the small car: where it is, where it can go, its small jobs, and what belongs to it. */
export function CarPage({ own, balance, now, onSay }: { own: OwnerCar & { car: Car }; balance: number | null; now: number; onSay: (text: Text) => void }) {
  const { car } = own;
  const { trip } = car;
  const [isPlate, setIsPlate] = useState(false);
  const turning = useDecision('car-turn');
  const turn = async () => { if (await turning.run(trip?.id, turnCar) !== undefined) void reloadCar(); };
  return (
    <div className="scroll plan car-page">
      <div className="plan-head">
        <header className="truck-head">
          <Icon name="car" />
          <div>
            <h2>{car.name} <small>{carName[car.model]}, your own car</small></h2>
            <p>{carState(car, now)}.</p>
            <span className="plate-and-flags"><SmallPlate plate={car.plate} /></span>
          </div>
        </header>
        <div className="buttons next-step"><Link to={{ panel: 'map', isCar: true }} className={own.job && !trip ? 'plain' : 'action'}>{trip ? 'Show it on the map' : 'Drive somewhere'}</Link></div>
      </div>
      <div className="plan-side">
        <section className="its-look" aria-label="Its look">
          <CarShow look={lookOfCar(car)} text={`${car.name}, ${carName[car.model]}`} />
          <Link to={{ panel: 'trucks', isCar: true, isLook: true }} className="plain" data-choice="look-car">Paint and rename</Link>
          <button type="button" className="plain" onClick={() => setIsPlate(true)}>Own number plate</button>
        </section>
        {isPlate && <PlateDialog of="car" id={0} name={car.name} plate={car.plate} balance={balance} onClose={() => { setIsPlate(false); void reloadCar(); }} />}
      </div>
      <div className="plan-facts">
        {trip && (
          <section>
            <h3>On the way</h3>
            <dl className="load">
              <dt>There at</dt><dd>{clock(trip.arrivesAt)}, in {duration(Math.max(0, trip.arrivesAt - now))}</dd>
              <dt>Way</dt><dd>{kilometres(trip.meters)}</dd>
              <dt>Fuel and wear</dt><dd>{exactMoney(trip.cost)}</dd>
            </dl>
            {!trip.isBack && <button type="button" className="plain" aria-disabled={turning.isBusy} onClick={() => void turn()}>Turn around</button>}
            {!trip.isBack && <p className="hint">Then it drives back {toPlace(trip.from.name)}, and you only pay for what it really drives.</p>}
            <Failed failure={turning.failure} />
          </section>
        )}
        <Jobs own={own} isDriving={trip !== null} />
        <section>
          <h3>Sightseeing</h3>
          <p>You have seen a place when you stop there. Castles, lakes, mountains and race tracks wait for you, and postcards, great roads and your own roads count, too.</p>
          <Link to={{ panel: 'notebook', isSeen: true }} className="plain with-icon"><Icon name="special" />What you have seen</Link>
        </section>
        <section className="ownership">
          <h3>Yours</h3>
          <dl className="load"><dt>It has driven</dt><dd>{kilometres(car.meters)}</dd><dt>Selling pays now</dt><dd>{money(car.value)}</dd></dl>
          <p className="hint">{trip ? 'You can sell it when it stands.' : 'You always drive it yourself, so it needs no driver. Its fuel and its upkeep are in the price of each trip.'}</p>
          {!trip && (
            <Ask about="car-sell" label="Sell it" title={`Sell ${car.name}?`} submit={`Sell it for ${money(car.value)}`} back={car.value} action={async (key) => {
              const { amount } = await sellCar(car.value, key);
              leave({ panel: 'trucks' });
              void reloadCar();
              onSay({ truck: noTruck, title: `${car.name} is sold`, amount: roundChange(amount), detail: 'You keep everything that you have seen with it.' });
              return true;
            }}>
              <p>You get {money(car.value)}. What you have seen stays yours.{own.job && ' The small job ends, and nobody pays for it.'}</p>
            </Ask>
          )}
        </section>
      </div>
    </div>
  );
}

/** At most one at a time. Those with money lead from one place to another one. */
function Jobs({ own: { job, jobs, lastJob }, isDriving }: { own: OwnerCar; isDriving: boolean }) {
  const { run, isBusy, failure } = useDecision('car-job');
  const act = async (one: CarJob, what: typeof takeJob) => { if (await run([one.id, what === takeJob], (key) => what(one.id, key)) !== undefined) void reloadCar(); };
  return (
    <section className="car-jobs">
      <h3>{job ? 'Your small job' : 'Small jobs near by'}</h3>
      {job ? (
        <div className="car-job">
          <b>{jobName(job)}</b>{job.pays > 0 && <strong>{money(job.pays)}</strong>}
          <p>{job.state === 'toStart' ? 'First' : 'Now'} {toPlace(nextOf(job).name)}{job.from && job.state === 'toStart' && `, and then ${toPlace(job.to.name)}`}.</p>
          <div className="buttons">
            <Link to={{ panel: 'map', isCar: true, to: inAddress(nextOf(job)) }} className="action">Show me the way</Link>
            <button type="button" className="quiet" aria-disabled={isBusy} onClick={() => void act(job, giveUpJob)}>Give it up</button>
          </div>
        </div>
      ) : (
        <>
          {lastJob && <div className="car-job is-over" role="status"><b>{jobName(lastJob)}</b><p>{endText(lastJob)}</p>{lastJob.tells && <ul>{lastJob.tells.map((t) => <li key={t}>{t}</li>)}</ul>}{lastJob.kind === 'truck' && lastJob.state === 'done' && lastJob.ad !== null && <Link to={{ panel: 'trucks', isUsed: true, ad: lastJob.ad }} className="plain">Open its ad</Link>}</div>}
          {jobs.map((one) => (
            <div key={one.id} className="car-job">
              <b>{jobName(one)}</b><strong>{one.pays > 0 ? money(one.pays) : 'No money'}</strong>
              <p>{jobText(one)} <span>{one.from ? `${one.from.name} to ${one.to.name}` : one.to.name}{one.until !== null && `, until ${clock(one.until)}`}</span></p>
              <button type="button" className="plain" aria-disabled={isBusy} onClick={() => void act(one, takeJob)}>Take it</button>
            </div>
          ))}
          {!jobs.length && <p className="hint">{isDriving ? 'There are new ones when you stand somewhere.' : 'Nobody here needs you at the moment. There are others at another place.'}</p>}
          {jobs.length > 0 && <p className="hint">They pay for the fuel and a coffee. A van earns much more.</p>}
        </>
      )}
      <Failed failure={failure} />
    </section>
  );
}
