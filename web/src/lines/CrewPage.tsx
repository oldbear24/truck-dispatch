import { useEffect, useState } from 'react';
import { getPeople, sentence } from '../api';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { clock, exactMoney, money, past, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { Face } from '../people/Face';
import '../people/people.css';
import { Bill, missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import type { Carrier, Line } from './api';
import { type Crew, type CrewApplicant, dismissMember, hireMember, learnRole, type Member, placeCrewAdvert, readCrewMessages } from './crewApi';
import { lowRole, memberState, roleName, withArticle } from './crewWords';
import './crew.css';
import { reloadCrew, useCrew } from './useCrew';
import { reloadLines } from './useLines';
import { kindOf, nameOf } from './words';

/** Everybody who works on the trains, the planes or the boats, those who would like to, and what they have said. */
export function CrewPage({ line, balance, now }: { line: Line; balance: number | null; now: number }) {
  const { crew, error } = useCrew();
  const { low } = kindOf[line.kind];
  const own = new Set(line.carriers.map((c) => c.id));
  const jobs = crew?.adverts.filter((a) => a.line === line.id) ?? [];
  const isOurs = ({ role }: { role: Member['role'] }) => jobs.some((a) => a.role === role);
  const members = crew?.members.filter(isOurs) ?? [];
  const waiting = crew?.applicants.filter((a) => isOurs(a) && a.until > now) ?? [];
  const messages = crew?.messages.filter((m) => own.has(m.carrier)) ?? [];
  return (
    <div className="crew-page">
      <Link to={{ panel: 'freight', line: line.id }} className="quiet with-icon"><Icon name="back" />Back to the line</Link>
      <header>
        <h2>People on your {low}s</h2>
        <p className="hint">A hired person comes for each trip by itself, so you never have to do anything here. Your own people cost less, and they get to know their {low}.</p>
      </header>
      {error && <Trouble what="The list of people" isOld={crew !== null} error={error} onRetry={() => void reloadCrew()} />}
      {!crew && !error && <p className="hint" role="status">Calling everybody together…</p>}
      {crew && (
        <>
          {waiting.length > 0 && <Waiting waiting={waiting} />}
          <section aria-label="Your people">
            <h3>Your people</h3>
            {members.length === 0 && <p className="hint">Nobody yet. Hired people do all the work.</p>}
            <ul className="members">{members.map((m) => <MemberCard key={m.id} member={m} line={line} now={now} />)}</ul>
          </section>
          <Jobs line={line} jobs={jobs} balance={balance} />
          <School line={line} crew={crew} balance={balance} />
          <Messages line={line} messages={messages} />
        </>
      )}
    </div>
  );
}

function MemberCard({ member, line, now }: { member: Member; line: Line; now: number }) {
  const cityName = useCityName();
  const [isAsking, setAsking] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(`member-${member.id}`);
  const carrier = line.carriers.find((c) => c.id === member.carrier);
  const send = async () => {
    if (await run('dismiss', (key) => dismissMember(member.id, key)) === undefined) return;
    setAsking(false);
    void reloadCrew();
    void reloadLines();
  };
  const goes = member.wasDriver === null ? `Let ${member.name} go` : `Send ${member.name} back to the trucks`;
  return (
    <li className="line-card">
      <Face face={member.face} age={member.age} size={88} />
      <div>
        <h4>{member.name}, {member.age}</h4>
        <p>{roleName[member.role]}, at home in {cityName(member.homeCity)}</p>
        <p><b>{memberState(member, line, now, cityName)}</b></p>
        <p className="hint">{exactMoney(member.wagePerHour)} for each hour of a trip. {plural(member.trips, 'finished trip')}{carrier && member.knows > 0 && `, ${member.knows} of them with ${nameOf(line.kind, carrier)}`}.</p>
        {member.traits.length > 0 && <ul className="traits">{member.traits.map((t) => <li key={t.id}>{t.text}</li>)}</ul>}
        {!carrier?.trip ? <button type="button" className="quiet" onClick={() => setAsking(true)}>{goes}</button> : null}
      </div>
      {isAsking && (
        <Confirm title={`${goes}?`} submit={goes} isBusy={isBusy} failure={failure} onSubmit={send} onClose={() => { setAsking(false); clear(); }}>
          <p>{member.wasDriver === null ? `${member.name} leaves your company and does not come back. It costs nothing, but a new advert does.` : `${member.name} drives trucks again and keeps the licence.`}{carrier && member.seat !== 'pupil' && ` A hired person takes the seat in ${nameOf(line.kind, carrier)} from then on.`}</p>
        </Confirm>
      )}
    </li>
  );
}

/** Those who have read the advert. */
function Waiting({ waiting }: { waiting: readonly CrewApplicant[] }) {
  const cityName = useCityName();
  const { run, isBusy, failure } = useDecision('crew-hire');
  const hire = async (id: number) => {
    if (isBusy || await run(id, (key) => hireMember(id, key)) === undefined) return;
    void reloadCrew();
  };
  return (
    <section aria-label="Applicants">
      <h3>{plural(waiting.length, 'person wants', 'people want')} to work for you</h3>
      <p className="hint">What they say is true, but not everything. They wait until {clock(Math.min(...waiting.map((a) => a.until)))}.</p>
      <Failed failure={failure} />
      <ul className="crew-applicants">
        {waiting.map((a) => (
          <li key={a.id} className="applicant">
            <Face face={a.face} age={a.age} size={112} />
            <span className="who"><b>{a.name}, {a.age}</b><span>{roleName[a.role]} from {cityName(a.homeCity)}</span></span>
            <q>{a.words}</q>
            <span className="wage"><b>{exactMoney(a.wagePerHour)}</b> per hour</span>
            <button type="button" className="action" aria-disabled={isBusy} onClick={() => hire(a.id)}>Hire {a.name}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Jobs({ line, jobs, balance }: { line: Line; jobs: Crew['adverts']; balance: number | null }) {
  const { run, isBusy, failure } = useDecision('crew-advert');
  const place = async ({ role, price }: Crew['adverts'][number]) => {
    if (isBusy || await run([role, price], (key) => placeCrewAdvert(role, price, key)) === undefined) return;
    void reloadCrew();
  };
  return (
    <section aria-label="Find new people">
      <h3>Find new people</h3>
      <p className="hint">Three people come at once, and wait for one game day. You can hire one, more or nobody.</p>
      <Failed failure={failure} />
      <ul className="crew-jobs">
        {jobs.map((a) => {
          const lacks = missing(a.price, balance);
          const canPlace = a.canPlace && lacks === 0 && balance !== null;
          return (
            <li key={a.role}>
              <span><b>{roleName[a.role]} wanted</b>{!a.canPlace && a.why ? <small>{sentence(a.why)}</small> : lacks > 0 ? <small>There is not enough money in the bank for that.</small> : <small>For your {kindOf[line.kind].low}s</small>}</span>
              <button type="button" className="plain" aria-disabled={!canPlace || isBusy} aria-label={`Place an advert for ${withArticle(a.role)} for ${money(a.price)}`} onClick={() => canPlace && place(a)}>Place an advert, {money(a.price)}</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Truck drivers can learn some of the jobs. */
function School({ line, crew, balance }: { line: Line; crew: Crew; balance: number | null }) {
  const lessons = crew.school.filter((s) => s.line === line.id);
  const { data } = useLoaded(async () => (lessons.length ? getPeople() : null), crew);
  // The player and the first helper always stay with the trucks.
  const drivers = data?.drivers.filter((d) => d.canLeave) ?? [];
  const [driver, setDriver] = useState<number | null>(null);
  const [on, setOn] = useState<Carrier['id'] | null>(null);
  const [isAsking, setAsking] = useState(false);
  const { run, isBusy, failure, clear } = useDecision('crew-school');
  const lesson = lessons[0];
  if (!lesson) return null;
  const pupil = drivers.find((d) => d.id === driver);
  const price = pupil && lesson.licensed?.includes(pupil.id) ? 0 : lesson.price;
  const carrier = line.carriers.find((c) => c.id === on) ?? line.carriers[0];
  const send = async () => {
    if (!pupil || !carrier || await run([pupil.id, lesson.role, carrier.id, price], (key) => learnRole(pupil.id, lesson.role, carrier.id, price, key)) === undefined) return;
    setAsking(false);
    setDriver(null);
    void reloadCrew();
  };
  return (
    <section aria-label="Learn a new job">
      <h3>Truck drivers can learn it</h3>
      <p className="hint">One of your truck drivers becomes {withArticle(lesson.role)} after {plural(lesson.trips, 'trip')} beside the others, for half of the wage. The truck needs somebody else then.</p>
      {lesson.why ? <p className="notice">{sentence(lesson.why)}</p> : drivers.length === 0 ? <p className="hint">You have no truck driver who could do that.</p> : (
        <div className="seat-change">
          <select aria-label="Truck driver" value={driver ?? ''} onChange={(e) => setDriver(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">Choose a driver</option>
            {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          {line.carriers.length > 1 && <select aria-label="Learns on" value={carrier?.id} onChange={(e) => setOn(Number(e.target.value))}>{line.carriers.map((c) => <option key={c.id} value={c.id}>on {nameOf(line.kind, c)}</option>)}</select>}
          <button type="button" className="plain" aria-disabled={!pupil || !carrier} onClick={() => pupil && carrier && setAsking(true)}>{price ? `Teach, ${money(price)}` : 'Go back to this job, free'}</button>
        </div>
      )}
      {isAsking && pupil && carrier && (
        <Confirm title={`Make ${pupil.name} ${withArticle(lesson.role)}?`} submit={price ? `Pay ${money(price)}` : 'Yes, go'} isBusy={isBusy} failure={failure} canSubmit={missing(price, balance) === 0 && balance !== null} onSubmit={send} onClose={() => { setAsking(false); clear(); }}>
          {price > 0
            ? <p>{pupil.name} leaves the trucks and learns on {nameOf(line.kind, carrier)}. After {plural(lesson.trips, 'trip')}, {pupil.name} is {withArticle(lesson.role)}, and can go back to the trucks at any time.</p>
            : <p>The lessons of {pupil.name} are paid already, so this costs nothing. {pupil.name} leaves the trucks for {nameOf(line.kind, carrier)}, and can come back at any time.</p>}
          {price > 0 && <Bill what="The lessons cost" price={price} balance={balance} />}
        </Confirm>
      )}
    </section>
  );
}

function Messages({ line, messages }: { line: Line; messages: Crew['messages'] }) {
  // Whoever sees them has read them. They stay marked as new as long as the page is open.
  const [fresh] = useState(() => new Set(messages.filter((m) => !m.isRead).map((m) => m.id)));
  const newest = Math.max(0, ...messages.filter((m) => !m.isRead).map((m) => m.id));
  useEffect(() => { if (newest > 0) void readCrewMessages(newest).then(reloadCrew, () => {}); }, [newest]);
  if (!messages.length) return null;
  return (
    <section aria-label="What they say">
      <h3>What they say</h3>
      <ul className="crew-messages">
        {messages.map((m) => {
          const carrier = line.carriers.find((c) => c.id === m.carrier);
          return (
            <li key={m.id} className={fresh.has(m.id) || !m.isRead ? 'is-new' : undefined}>
              <Face face={m.face} age={m.age} size={40} />
              <div><b>{m.name}</b> <small>{lowRole(m.role)}{carrier && ` of ${nameOf(line.kind, carrier)}`}, {past(m.at)}</small><p>{m.text}</p></div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
