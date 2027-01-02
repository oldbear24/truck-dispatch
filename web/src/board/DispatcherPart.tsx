import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Dispatcher, dismissDispatcher, hireDispatcher, type Rules, sentence, setPlanned, setRules, type Truck } from '../api';
import { Failed } from '../Failed';
import { ferries } from '../ferry/ferries';
import { clock, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import type { Office } from '../hooks/useDispatcher';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { Face } from '../people/Face';
import { Bill, missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import { about, realTime } from '../shop/words';
import { useTrailers } from '../trailers/trailers';
import { TruckSign, VehicleName } from '../TruckSign';
import { isSameRules, planState, ruleText } from './words';

interface Props {
  /** The first one, or the second one in an office of level 2. */
  desk?: number;
  office: Office;
  fleet: Truck[];
  balance: number | null;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  isPhone: boolean;
  onHired: () => void;
  onDismissed: (person: { name: string }) => void;
}

const isPlannedAt = ({ own }: Truck, desk: number) => own?.isPlanned === true && (own.desk ?? 1) === desk;
const deskName = (desk: number) => (desk === 1 ? 'dispatcher' : `dispatcher-${desk}`);

/** Somebody who books the next loads by two rules: how to hire them, what they may do, and for which trucks. */
export function DispatcherPart(props: Props) {
  const { office, fleet, isPhone, desk = 1 } = props;
  const { data, error, reload } = office;
  const box = useRef<HTMLDetailsElement>(null);
  const person = data?.person;
  const planned = fleet.filter((t) => isPlannedAt(t, desk)).length;
  // Its button goes away with a decision, so the keyboard goes on with what comes instead.
  const stay = () => box.current?.querySelector('summary')?.focus();
  return (
    <details className="office" ref={box} open={!isPhone && desk === 1}>
      <summary>
        <Icon name="dispatcher" />
        <b>{desk === 1 ? 'Dispatcher' : 'Second dispatcher'}</b>
        {data && <span className={person && person.state !== 'works' ? 'is-bad' : undefined}>{!person ? 'Nobody yet' : person.state === 'works' ? `${person.name} plans ${plural(planned, 'truck')}` : `${person.name} does not plan now`}</span>}
      </summary>
      <div className="office-in">
        {error && <Trouble what="The dispatcher's desk" isOld={data !== null} error={error} onRetry={reload} />}
        {!data && !error && <p className="hint" role="status">Looking into the office…</p>}
        {data && (data.person ? <Works {...props} data={data} person={data.person} onStay={stay} /> : <Hire {...props} data={data} onStay={stay} />)}
      </div>
    </details>
  );
}

interface PartProps extends Props { data: Dispatcher; onStay: () => void }

/** What the job is about. The honest part is that nobody plans better than somebody who thinks. */
const Job = ({ children }: { children?: ReactNode }) => (
  <p>A dispatcher books the next load for the trucks that you choose, also while you sleep. They only follow two rules, so you earn more if you plan with care yourself. {children}</p>
);

function Terms({ data: { terms }, speed }: Pick<PartProps, 'data' | 'speed'>) {
  return (
    <dl className="load">
      <dt>Wage</dt><dd>{money(terms.wage)} every {plural(terms.everyDays, 'game day')}</dd>
      <dt>In real time</dt><dd>every {about(realTime(terms.everyDays, speed))}</dd>
      <dt>For each load that they book</dt><dd>{money(terms.perLoad)}</dd>
    </dl>
  );
}

function Hire({ desk = 1, data, fleet, balance, speed, office, onHired, onStay }: PartProps) {
  const { terms, canHire, why } = data;
  const { run, isBusy, failure } = useDecision(deskName(desk));
  const lacks = missing(terms.wage, balance);
  const isPossible = canHire && lacks === 0 && balance !== null;
  const hire = async () => {
    if (!isPossible) return;
    if (await run('hire', (key) => hireDispatcher(key, desk)) === undefined) return;
    onStay();
    office.reload();
    onHired();
  };
  return (
    <div className="office-hire">
      <Job />
      <Terms data={data} speed={speed} />
      {/* The test companies of the server show that one truck does not earn the wage. */}
      {fleet.filter((t) => t.type === 'truck').length < 2 && <p className="hint">With only one truck, the wage costs more than the help brings. Come back when your company has grown.</p>}
      <Failed failure={failure} />
      {!canHire && lacks === 0 && <p className="notice">{why ? sentence(why) : 'You cannot hire a dispatcher now.'}</p>}
      {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
      <div className="result">
        <Bill what="First wage" price={terms.wage} balance={balance} />
        <button type="button" className="action" aria-disabled={!isPossible || isBusy} onClick={hire}>{isBusy ? 'One moment…' : 'Hire a dispatcher'}</button>
      </div>
    </div>
  );
}

function Works({ desk = 1, data, person, fleet, now, office, onDismissed, onStay }: PartProps & { person: NonNullable<Dispatcher['person']> }) {
  const [isAsking, setIsAsking] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(deskName(desk));
  const { name, age, face, state, nextPayAt } = person;
  const trucks = fleet.filter((t) => t.type === 'truck');
  const knowsTrailers = useTrailers() !== null;
  const dismiss = async () => {
    if (await run('dismiss', (key) => dismissDispatcher(key, desk)) === undefined) return;
    setIsAsking(false);
    onStay();
    office.reload();
    onDismissed(person);
  };
  return (
    <>
      <header className="office-person">
        <Face face={face} age={age} size={84} isGlad={state === 'works'} />
        <div>
          <h3>{name}, {age}</h3>
          <Job>
            {state === 'unpaid' ? null : `The next wage of ${money(data.terms.wage)} is due at ${clock(nextPayAt)}, and each load that ${name} books costs ${money(data.terms.perLoad)}.`}
          </Job>
        </div>
      </header>
      {state === 'unpaid' && <p className="notice" role="status">There was not enough money for the wage of {money(data.terms.wage)}. {name} does not plan until it is paid. Loads that are booked stay booked.</p>}
      {state === 'waits' && <p className="notice" role="status">You were away for a week, so {name} has stopped booking. Now that you are back, it goes on soon.</p>}
      <section>
        <h3>Trucks that {name} plans</h3>
        {trucks.length > 0 ? <ul className="plan-switches">{trucks.map((t) => <PlanSwitch key={t.id} desk={desk} truck={t} person={person} now={now} />)}</ul>
          : <p className="hint">You have no truck now. Vans are always planned by you. <Link to={{ panel: 'trucks', isDealer: true }}>Get a truck</Link></p>}
        {knowsTrailers && trucks.length > 0 && <p className="hint">{name} never changes a trailer. Each truck gets only loads for the one behind it, and never a load that is too heavy.</p>}
        {trucks.length > 0 && trucks.length < fleet.length && <p className="hint">Vans are always planned by you.</p>}
      </section>
      <RulesPart desk={desk} data={data} name={name} office={office} />
      <section>
        <h3>Part ways</h3>
        <button type="button" className="plain" onClick={() => setIsAsking(true)}>Let {name} go</button>
      </section>
      {isAsking && (
        <Confirm title={`Let ${name} go?`} submit={`Let ${name} go`} isBusy={isBusy} failure={failure} onSubmit={dismiss} onClose={() => { setIsAsking(false); clear(); }}>
          <p>{name} leaves your company, and you do not get the last wage back. Loads that are booked stay booked. After that you plan everything yourself again.</p>
          <p className="hint">Somebody new costs {money(data.terms.wage)} at once.</p>
        </Confirm>
      )}
    </>
  );
}

/** Whether the dispatcher books the next loads of one truck, and what they do with it now. */
function PlanSwitch({ desk, truck, person, now }: { desk: number; truck: Truck; person: Dispatcher['person']; now: number }) {
  const isPlanned = isPlannedAt(truck, desk);
  const isElsewhere = truck.own?.isPlanned === true && !isPlanned;
  // The switch moves at once, and the live connection tells a moment later that it has worked.
  const [wish, setWish] = useState<boolean | null>(null);
  const { run, isBusy, failure } = useDecision(`planned-${truck.id}`);
  useEffect(() => setWish(null), [isPlanned]);
  const isOn = wish ?? isPlanned;
  const turn = async () => {
    if (isBusy) return;
    setWish(!isOn);
    if (await run(!isOn, () => setPlanned(truck.id, !isOn, desk)) === undefined) setWish(null);
  };
  const state = planState(truck, person, now);
  return (
    <li>
      <button type="button" role="switch" aria-checked={isOn} className="plan-switch" onClick={turn}>
        <TruckSign number={truck.number} type={truck.type} />
        <b><VehicleName vehicle={truck} /></b>
        <span className={isOn && state?.isBad ? 'is-bad' : undefined}>{!isOn ? (isElsewhere ? 'The other dispatcher plans it.' : 'You plan it.') : state?.text ?? 'One moment…'}</span>
        <i className="lever" aria-hidden="true" />
      </button>
      <Failed failure={failure} />
    </li>
  );
}

const steps = { minPerKm: 5, maxEmptyKm: 10 };
type Measured = keyof typeof steps;

/** The two rules. They count only after the button, because a slider passes many values that nobody wants. */
function RulesPart({ desk, data: { rules, limits }, name, office }: { desk: number; data: Dispatcher; name: string; office: Office }) {
  const [draft, setDraft] = useState<Rules | null>(null);
  const [saved, setSaved] = useState<Rules | null>(null);
  const { run, isBusy, failure, clear } = useDecision(`${deskName(desk)}-rules`);
  const shown = draft ?? rules;
  // After saving, the old rules are on this page until the server has answered again.
  const isSaved = saved !== null && isSameRules(shown, saved);
  const isChanged = !isSaved && !isSameRules(shown, rules);
  const change = (more: Partial<Rules>) => {
    setDraft({ ...shown, ...more });
    setSaved(null);
    clear();
  };
  const save = async () => {
    if (!isChanged || await run(shown, () => setRules(shown, desk)) === undefined) return;
    setSaved(shown);
    office.reload();
  };
  const slider = (rule: Measured, title: string, about: string) => (
    <label className="rule">
      <b>{title}</b>
      <output>{ruleText[rule](shown[rule])}</output>
      <input type="range" min={limits[rule][0]} max={limits[rule][1]} step={steps[rule]} value={shown[rule]} disabled={isBusy} aria-valuetext={ruleText[rule](shown[rule])} onChange={(e) => change({ [rule]: Number(e.target.value) })} />
      <small>{about}</small>
    </label>
  );
  return (
    <section>
      <h3>The two rules</h3>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        {slider('minPerKm', 'Lowest pay', 'Counted over all km, also the empty ones, and after a penalty for a late delivery.')}
        {slider('maxEmptyKm', 'Longest empty drive to a load', 'Only to another city. Short drives within a city do not count.')}
        {/* Only where there is a ferry, and a server that knows this rule. */}
        {shown.overSea !== undefined && ferries().length > 0 && (
          <button type="button" role="switch" aria-checked={shown.overSea} className="plan-switch service-switch" disabled={isBusy} onClick={() => change({ overSea: !shown.overSea })}>
            <b>Also loads over the sea</b>
            <span>{shown.overSea ? `${name} counts the price of the ferry and the time at sea.` : `${name} never sends a vehicle on a ferry.`}</span>
            <i className="lever" aria-hidden="true" />
          </button>
        )}
        <Failed failure={failure} />
        <div className="buttons">
          <button type="submit" className={isChanged ? 'action' : 'plain'} aria-disabled={!isChanged || isBusy}>{isBusy ? 'One moment…' : 'Save the rules'}</button>
          {isChanged && !isBusy && <button type="button" className="plain" onClick={() => { setDraft(null); clear(); }}>Undo</button>}
          <p role="status">{isSaved && `Saved. ${name} uses them for the next loads.`}</p>
        </div>
      </form>
    </section>
  );
}
