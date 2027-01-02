import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { type Driver, type Truck, dismiss, setDriver } from '../api';
import { useCityName, useNames } from '../cities';
import { Failed } from '../Failed';
import { clock, exactMoney, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import type { Crew } from '../hooks/usePeople';
import type { Lines } from '../lines/api';
import { type Crew as Crews, type CrewMessage, readCrewMessages } from '../lines/crewApi';
import { CrewInterview } from '../lines/CrewInterview';
import { CrewMember, CrewRow } from '../lines/CrewMember';
import { groupsOf, lineOfMember, linesOfRole, roleName } from '../lines/crewWords';
import { LearnJob } from '../lines/LearnJob';
import { type Role, roles } from '../lines/roles';
import { reloadCrew, useCrew } from '../lines/useCrew';
import { Link } from '../Link';
import { Split } from '../panels/Split';
import { Trouble } from '../panels/Trouble';
import { Confirm } from '../shop/Confirm';
import { truckState } from '../text';
import { TruckSign } from '../TruckSign';
import { typeName } from '../vehicles';
import { trainText } from './ChooseDriver';
import { Face } from './Face';
import { Interview } from './Interview';
import './people.css';
import { isFree, isWithoutDriver, waitingNow } from './crew';

interface Props {
  /** The driver in the address, or somebody from a train, a plane or a boat. */
  chosen?: number;
  member?: number;
  isInterview: boolean;
  /** The kind of work for which somebody is wanted. Without it, the drivers. */
  job?: Role;
  /** Null with a server that has no trains, planes and boats. */
  lines: Lines | null;
  isPhone: boolean;
  crew: Crew;
  fleet: Truck[];
  balance: number | null;
  speed: number;
  now: number;
  onHired: (driver: { id: number; name: string }) => void;
  onDismissed: (driver: Driver) => void;
  onAssigned: (driver: Driver, truck: Truck) => void;
}

/** Everybody who drives for the company, and those who would like to. */
export function People({ chosen, member: memberId, isInterview, job, lines, isPhone, crew, fleet, balance, speed, now, onHired, onDismissed, onAssigned }: Props) {
  const { data, error, reload } = crew;
  const waiting = waitingNow(data, now);
  // The list may need a moment to know somebody who has just been hired.
  const [newest, setNewest] = useState<number | null>(null);
  // A large screen always shows somebody.
  const isStart = chosen === undefined && memberId === undefined && !isInterview && !isPhone;
  // Those who work on trains, planes and boats
  const { crew: others } = useCrew();
  const linesOf = (role: Role) => linesOfRole(lines?.lines ?? [], role);
  const member = others?.members.find((m) => m.id === memberId);
  const line = member && lineOfMember(lines?.lines ?? [], member);
  const jobs = roles.filter((r) => others && linesOf(r)[0]?.carriers.length);
  const askers = others?.applicants.filter((a) => a.until > now && jobs.includes(a.role)) ?? [];
  const fresh = useFresh(others);
  const everybody = [...waiting, ...askers];
  const driver = data?.drivers.find((d) => d.id === (isStart ? data.drivers[0]?.id : chosen));
  const showsInterview = isInterview || (isStart && (waiting.length > 0 || !driver));
  // Whoever waits is shown first.
  const wanted = job && jobs.includes(job) ? job : undefined;
  const firstJob = waiting.length === 0 ? askers[0]?.role : undefined;
  const list = (
    <>
      {error && <Trouble what="The list of people" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Calling everybody together…</p>}
      {data && (
        <>
          <Link to={{ panel: 'people', isInterview: true, job: firstJob }} className={everybody.length > 0 ? 'to-interview is-waiting' : 'to-interview'} data-choice="interview" aria-current={showsInterview || undefined}>
            <span className="faces" aria-hidden="true">{everybody.slice(0, 5).map((a) => <Face key={`${a.id}-${a.name}`} face={a.face} age={a.age} size={36} />)}</span>
            <b>{everybody.length > 0 ? `${plural(everybody.length, 'person wants', 'people want')} to work for you` : jobs.length ? 'Find new people' : 'Find a new driver'}</b>
            <span>{waiting.length > 0 ? (data.applicantsUntil !== null && `They wait until ${clock(data.applicantsUntil)}`) : askers.length > 0 ? `They wait until ${clock(Math.min(...askers.map((a) => a.until)))}` : 'With a job advert'}</span>
          </Link>
          <h2>{others?.members.length ? 'Your people' : 'Your drivers'}</h2>
          {!!others?.members.length && <h3 className="fleet-kind">Drivers</h3>}
          <ul className="crew">
            {data.drivers.map((d) => (
              <li key={d.id}>
                <Link to={{ panel: 'people', driver: d.id }} data-choice={`driver-${d.id}`} aria-current={(d === driver && !showsInterview) || undefined}>
                  <Face face={d.face} age={d.age} size={48} />
                  <span className="called">{d.name}</span>
                  <span className="state">{jobOf(d, fleet, now)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {others && groupsOf.map(({ name, roles: some }) => {
            const list = others.members.filter((m) => some.includes(m.role));
            return list.length > 0 && (
              <Fragment key={name}>
                <h3 className="fleet-kind">{name}</h3>
                <ul className="crew">{list.map((m) => <CrewRow key={m.id} member={m} line={lineOfMember(lines?.lines ?? [], m)} said={fresh.find((x) => x.member === m.id)?.text} isChosen={m === member} now={now} />)}</ul>
              </Fragment>
            );
          })}
        </>
      )}
    </>
  );
  return (
    <Split id="people" list={list} about={showsInterview ? 'Job interview' : member?.name ?? driver?.name ?? 'Driver'} isChosen={chosen !== undefined || memberId !== undefined || isInterview} back="Everybody">
      {!data ? <div className="scroll" /> : showsInterview ? (
        <>
          {jobs.length > 0 && <KindOfWork jobs={jobs} chosen={wanted} waiting={(r) => (r ? askers.filter((a) => a.role === r) : waiting).length} />}
          {wanted && others ? <CrewInterview key={wanted} role={wanted} line={linesOf(wanted)[0]!} crew={others} balance={balance} speed={speed} now={now} />
            : <Interview people={data} waiting={waiting} vehicles={fleet.length} balance={balance} speed={speed} onReload={reload} onHired={(d) => { setNewest(d.id); onHired(d); }} />}
        </>
      )
        : memberId !== undefined ? (member && line ? <CrewMember key={member.id} member={member} line={line} all={linesOf(member.role)} messages={others!.messages.filter((m) => m.member === member.id)} now={now} onGone={reload} />
          : <div className="scroll"><p className="hint" role="status">{others ? 'This person does not work for you.' : 'Calling everybody together…'}</p></div>)
        : driver ? <Details key={driver.id} driver={driver} fleet={fleet} speed={speed} now={now} onReload={reload} onDismissed={onDismissed} onAssigned={onAssigned} school={lines && others && <LearnJob driver={driver} lines={lines} crew={others} balance={balance} onDone={reload} />} />
          : <div className="scroll"><p className="hint" role="status">{chosen === newest ? 'Shaking hands…' : 'This person does not work for you.'}</p></div>}
    </Split>
  );
}

/** The kinds of work, as the loads for trucks and vans stand beside each other. */
function KindOfWork({ jobs, chosen, waiting }: { jobs: readonly Role[]; chosen: Role | undefined; waiting: (role: Role | undefined) => number }) {
  return (
    <nav className="kind-of-work" aria-label="Kind of work">
      {[undefined, ...jobs].map((r) => <Link key={r ?? 'driver'} to={{ panel: 'people', isInterview: true, job: r }} className="plain" aria-current={r === chosen ? 'page' : undefined}>{r ? roleName[r] : 'Driver'}{waiting(r) > 0 && <><b aria-hidden="true">{waiting(r)}</b><span className="sr-only">, {waiting(r)} waiting</span></>}</Link>)}
    </nav>
  );
}

/** What the crews have said since the player was here last. Whoever sees it has read it, and it stays until the page is left. */
function useFresh(crew: Crews | null): readonly CrewMessage[] {
  const [fresh, setFresh] = useState<readonly CrewMessage[]>([]);
  const unread = crew?.messages.filter((m) => !m.isRead) ?? [];
  const newest = Math.max(0, ...unread.map((m) => m.id));
  useEffect(() => {
    if (!newest) return;
    setFresh((old) => [...unread.filter((m) => !old.some((o) => o.id === m.id)), ...old]);
    readCrewMessages(newest).then(reloadCrew, () => {});
  }, [newest]);
  return fresh;
}

function jobOf({ vehicleId, readyAt }: Driver, fleet: Truck[], now: number): string {
  const truck = fleet.find((t) => t.id === vehicleId);
  if (!truck) return 'Free, without a vehicle';
  return readyAt !== null && readyAt > now ? `${truck.name}, from ${clock(readyAt)}` : `${truck.name}${truck.trip ? ', on the road' : ''}`;
}

function Details({ driver, fleet, speed, now, onReload, onDismissed, onAssigned, school }: { driver: Driver; onReload: () => void; /** What else this driver can learn. */ school: ReactNode } & Pick<Props, 'fleet' | 'speed' | 'now' | 'onDismissed' | 'onAssigned'>) {
  const cityName = useCityName();
  const names = useNames();
  const { name, age, face, homeCity, wagePerHour, isOwner, canLeave, traits, trips, readyAt } = driver;
  const truck = fleet.find((t) => t.id === driver.vehicleId);
  const waiting = fleet.filter((t) => isWithoutDriver(t) && isFree(t));
  const [isAsking, setIsAsking] = useState(false);
  const leaving = useDecision(`driver-${driver.id}`);
  const giving = useDecision(`driver-${driver.id}`);
  const send = async () => {
    if (await leaving.run('dismiss', (key) => dismiss(driver.id, key)) === undefined) return;
    setIsAsking(false);
    onDismissed(driver);
  };
  const give = async (t: Truck) => {
    if (await giving.run(t.id, () => setDriver(t.id, driver.id)) === undefined) return;
    onReload();
    onAssigned(driver, t);
  };
  return (
    <div className="scroll person">
      <header>
        <Face face={face} age={age} size={168} />
        <div>
          <h2>{isOwner && name === 'You' ? 'You' : `${name}, ${age}`}</h2>
          <p>{isOwner ? 'The boss, who still likes to drive.' : `At home in ${cityName(homeCity)}.`}</p>
          <dl className="load">
            <dt>Wage</dt><dd>{exactMoney(wagePerHour)} per hour</dd>
            <dt>Finished trips</dt><dd>{trips}</dd>
          </dl>
          <p className="hint">Paid for the hours of a trip, and for nothing else.</p>
        </div>
      </header>
      {traits.length > 0 && (
        <section>
          <h3>What you know about {isOwner ? 'yourself' : name}</h3>
          <ul className="traits">{traits.map((t) => <li key={t.id}>{t.text}</li>)}</ul>
        </section>
      )}
      <section>
        <h3>Vehicle</h3>
        {truck ? (
          <Link to={{ panel: 'trucks', truck: truck.id }} className="their-vehicle">
            <TruckSign number={truck.number} type={truck.type} />
            <span><b>{truck.name}</b>{truckState(truck, now, names)}{!truck.trip && readyAt !== null && readyAt > now && `, can start at ${clock(readyAt)}`}</span>
          </Link>
        ) : waiting.length > 0 ? (
          <>
            <p>These stand without a driver. The way there by train takes {trainText(speed)}.</p>
            <div className="buttons">
              {waiting.map((t) => <button key={t.id} type="button" className="action" aria-disabled={giving.isBusy} onClick={() => give(t)}>Drive {t.name}</button>)}
            </div>
            <Failed failure={giving.failure} />
          </>
        ) : (
          <>
            <p>{isOwner ? 'You have' : `${name} has`} no vehicle now, because each one has a driver. That costs nothing.</p>
            <div className="buttons">
              <Link to={{ panel: 'trucks', isDealer: true }} className="action">Get another vehicle</Link>
              <Link to={{ panel: 'trucks' }} className="plain">Change who drives what</Link>
            </div>
          </>
        )}
      </section>
      {school}
      {canLeave && !isOwner && (
        <section>
          <h3>Part ways</h3>
          {!truck || isFree(truck) ? <button type="button" className="plain" onClick={() => setIsAsking(true)}>Let {name} go</button>
            : <p className="hint">Not now, because {truck.name} still has something to do. Wait until the {typeName[truck.type].toLowerCase()} stands without a next load.</p>}
        </section>
      )}
      {isAsking && (
        <Confirm title={`Let ${name} go?`} submit={`Let ${name} go`} isBusy={leaving.isBusy} failure={leaving.failure} onSubmit={send} onClose={() => { setIsAsking(false); leaving.clear(); }}>
          <p>{name} leaves your company and does not come back.{truck && ` ${truck.name} then has no driver.`} It costs nothing, but a new job advert does.</p>
        </Confirm>
      )}
    </div>
  );
}
