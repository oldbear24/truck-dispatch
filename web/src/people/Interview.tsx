import { useEffect, useState } from 'react';
import { type Applicant, hire, type People, placeAdvert, sentence } from '../api';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { clock, exactMoney, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Bill, missing } from '../shop/Bill';
import { about, realTime } from '../shop/words';
import { Face } from './Face';

interface Props {
  people: People;
  /** Those who are still here. */
  waiting: Applicant[];
  /** How many the company has. */
  vehicles: number;
  balance: number | null;
  speed: number;
  onReload: () => void;
  onHired: (driver: { id: number; name: string }) => void;
}

/** Three people at the kitchen table, and the player chooses one of them. Before that, the advert that brings them. */
export function Interview({ people, waiting, vehicles, balance, speed, onReload, onHired }: Props) {
  return waiting.length > 0 ? <Table until={people.applicantsUntil} waiting={waiting} isFull={people.drivers.length > vehicles} onReload={onReload} onHired={onHired} />
    : <Advert advert={people.advert} balance={balance} speed={speed} onReload={onReload} />;
}

/** @param isFull The company has one more driver than vehicles already. */
function Table({ until, waiting, isFull, onReload, onHired }: { until: number | null; isFull: boolean } & Pick<Props, 'waiting' | 'onReload' | 'onHired'>) {
  const cityName = useCityName();
  const [chosenId, setChosenId] = useState<number | null>(null);
  const { run, isBusy, failure, clear } = useDecision('people');
  const chosen = waiting.find((a) => a.id === chosenId);
  const agree = async () => {
    if (!chosen || isFull) return;
    const made = await run(['hire', chosen.id], (key) => hire(chosen.id, key));
    if (!made) return;
    onReload();
    onHired({ id: made.id, name: chosen.name });
  };
  // Somebody may have left in the meantime. But without a clear answer everybody stays here, so that the player can ask again.
  const isRefused = failure !== null && !failure.isUnclear;
  useEffect(() => { if (isRefused) onReload(); }, [isRefused, onReload]);
  return (
    <>
      <div className="scroll interview">
        <header>
          <h2>Who should drive for you?</h2>
          <p>What they say is true, but not everything.{until !== null && ` They wait until ${clock(until)}.`}</p>
        </header>
        <fieldset disabled={isBusy}>
          <legend className="sr-only">Applicants</legend>
          {waiting.map((a) => (
            <label key={a.id} className="applicant">
              <input type="radio" name="applicant" className="sr-only" checked={a.id === chosenId} onChange={() => { setChosenId(a.id); clear(); }} />
              <Face face={a.face} age={a.age} size={132} isGlad={a.id === chosenId} />
              <span className="who"><b>{a.name}, {a.age}</b><span>from {cityName(a.homeCity)}</span></span>
              <q>{a.words}</q>
              <span className="wage"><b>{exactMoney(a.wagePerHour)}</b> per hour</span>
            </label>
          ))}
        </fieldset>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {isFull && <p className="notice">You have more drivers than vehicles already. Get another vehicle first.</p>}
        <div className="result">
          <p>{chosen ? <><span>For each hour of a trip</span>{exactMoney(chosen.wagePerHour)}</> : <span>Choose somebody. You pay only for the hours of a trip.</span>}</p>
          <button type="button" className="action" aria-disabled={!chosen || isFull || isBusy} onClick={agree}>{isBusy ? 'One moment…' : chosen ? `Hire ${chosen.name}` : 'Hire'}</button>
        </div>
      </div>
    </>
  );
}

function Advert({ advert, balance, speed, onReload }: Pick<Props, 'balance' | 'speed' | 'onReload'> & Pick<People, 'advert'>) {
  const { price, canPlace, why } = advert;
  const { run, isBusy, failure } = useDecision('people');
  const lacks = missing(price, balance);
  const isPossible = canPlace && lacks === 0 && balance !== null;
  const place = async () => {
    if (!isPossible) return;
    // The button goes away, and the keyboard goes on with those who come.
    const details = document.activeElement?.closest<HTMLElement>('.details');
    await run('advert', placeAdvert);
    onReload();
    details?.focus();
  };
  return (
    <>
      <div className="scroll interview">
        <header>
          <h2>Find a new driver</h2>
          <p>Your advert hangs in every canteen by the motorway, and three people come to the yard at once.</p>
        </header>
        <div className="advert" aria-hidden="true">
          <b>Driver wanted</b>
          <span>Old trucks, good coffee, and a dog who comes along. Wages by the hour, always on time.</span>
        </div>
        <ul className="advert-facts">
          <li>You talk to all three, and hire whom you like, or nobody.</li>
          <li>They wait for one game day. That is {about(realTime(1, speed))} of real time.</li>
          <li>A driver is paid only for the hours of a trip. There is no salary while a vehicle stands.</li>
        </ul>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {!canPlace && lacks === 0 && <p className="notice">{why ? sentence(why) : 'You cannot place an advert now.'}</p>}
        {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
        <div className="result">
          <Bill what="Job advert" price={price} balance={balance} />
          <button type="button" className="action" aria-disabled={!isPossible || isBusy} onClick={place}>{isBusy ? 'One moment…' : 'Place the advert'}</button>
        </div>
      </div>
    </>
  );
}
