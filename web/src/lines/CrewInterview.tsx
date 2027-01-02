import { useEffect, useState } from 'react';
import { sentence } from '../api';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { clock, exactMoney, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { go } from '../navigation';
import { Face } from '../people/Face';
import { Bill, missing } from '../shop/Bill';
import { about, realTime } from '../shop/words';
import type { Line } from './api';
import { type Crew, hireMember, placeCrewAdvert } from './crewApi';
import { advertText, lowRole, roleName, withArticle } from './crewWords';
import type { Role } from './roles';
import { reloadCrew } from './useCrew';
import { kindOf } from './words';

interface Props { role: Role; line: Line; crew: Crew; balance: number | null; speed: number; now: number }

/** The talk with those who would like to work on a train, a plane or a boat. It is the same as with drivers: an advert first, and then three people. */
export function CrewInterview(props: Props) {
  const waiting = props.crew.applicants.filter((a) => a.role === props.role && a.until > props.now);
  return waiting.length > 0 ? <Table {...props} waiting={waiting} /> : <Advert {...props} />;
}

function Table({ role, waiting }: Props & { waiting: Crew['applicants'] }) {
  const cityName = useCityName();
  const [chosenId, setChosenId] = useState<number | null>(null);
  const { run, isBusy, failure, clear } = useDecision('people');
  const chosen = waiting.find((a) => a.id === chosenId);
  const agree = async () => {
    if (!chosen || await run(['hire', chosen.id], (key) => hireMember(chosen.id, key)) === undefined) return;
    await reloadCrew();
    go({ panel: 'people' });
  };
  // Somebody may have left in the meantime. But without a clear answer everybody stays here, so that the player can ask again.
  const isRefused = failure !== null && !failure.isUnclear;
  useEffect(() => { if (isRefused) void reloadCrew(); }, [isRefused]);
  return (
    <>
      <div className="scroll interview">
        <header>
          <h2>Who should be your {lowRole(role)}?</h2>
          <p>What they say is true, but not everything. They wait until {clock(Math.min(...waiting.map((a) => a.until)))}.</p>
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
        <div className="result">
          <p>{chosen ? <><span>For each hour of a trip</span>{exactMoney(chosen.wagePerHour)}</> : <span>Choose somebody. You pay only for the hours of a trip.</span>}</p>
          <button type="button" className="action" aria-disabled={!chosen || isBusy} onClick={agree}>{isBusy ? 'One moment…' : chosen ? `Hire ${chosen.name}` : 'Hire'}</button>
        </div>
      </div>
    </>
  );
}

function Advert({ role, line, crew, balance, speed }: Props) {
  const { run, isBusy, failure } = useDecision('people');
  const advert = crew.adverts.find((a) => a.role === role);
  if (!advert) return <div className="scroll interview"><p className="hint">Nobody looks for this work now.</p></div>;
  const { price, canPlace, why } = advert;
  const lacks = missing(price, balance);
  const isPossible = canPlace && lacks === 0 && balance !== null;
  const place = async () => {
    if (!isPossible || isBusy) return;
    // The button goes away, and the keyboard goes on with those who come.
    const details = document.activeElement?.closest<HTMLElement>('.details');
    await run(['advert', role, price], (key) => placeCrewAdvert(role, price, key));
    await reloadCrew();
    details?.focus();
  };
  return (
    <>
      <div className="scroll interview">
        <header>
          <h2>Find {withArticle(role)}</h2>
          <p>A hired person comes for each trip by itself, so you never have to look for anybody. But your own people cost less, and they get to know their {kindOf[line.kind].low}.</p>
        </header>
        <div className="advert" aria-hidden="true"><b>{roleName[role]} wanted</b><span>{advertText[role]}</span></div>
        <ul className="advert-facts">
          <li>Three people come at once. You talk to all of them, and hire whom you like, or nobody.</li>
          <li>They wait for one game day. That is {about(realTime(1, speed))} of real time.</li>
          <li>They are paid only for the hours of a trip. There is no salary while the {kindOf[line.kind].low} stands.</li>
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
