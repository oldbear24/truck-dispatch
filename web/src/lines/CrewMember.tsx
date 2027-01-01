import { useState } from 'react';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { exactMoney, past } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { leave } from '../navigation';
import { Face } from '../people/Face';
import { Confirm } from '../shop/Confirm';
import type { Line } from './api';
import { CarrierSign } from './CarrierSign';
import { type CrewMessage, dismissMember, type Member, type Seat, setSeat } from './crewApi';
import { freeSeats, lowRole, memberState, roleName, seatName } from './crewWords';
import './crew.css';
import { reloadCrew } from './useCrew';
import { reloadLines } from './useLines';
import { kindOf, lowName, nameOf } from './words';

const reload = () => { void reloadCrew(); void reloadLines(); };

/** Somebody who works on a train, a plane or a boat, on the same page as a driver. */
export function CrewMember({ member, line, all, messages, now, onGone }: { member: Member; line: Line; /** All lines on which this person can work. */ all: readonly Line[]; messages: readonly CrewMessage[]; now: number; /** One of them can be with the drivers again. */ onGone: () => void }) {
  const cityName = useCityName();
  const { name, age, face, homeCity, role, wagePerHour, trips, knows, traits, wasDriver } = member;
  const carrier = line.carriers.find((c) => c.id === member.carrier);
  const seats = carrier ? [] : freeSeats(all, role);
  const [isAsking, setAsking] = useState(false);
  const leaving = useDecision(`member-${member.id}`);
  const giving = useDecision(`member-${member.id}`);
  const send = async () => {
    if (await leaving.run('dismiss', (key) => dismissMember(member.id, key)) === undefined) return;
    setAsking(false);
    leave({ panel: 'people' });
    reload();
    onGone();
  };
  const sit = async (on: number, seat: Seat) => { if (await giving.run([on, seat], (key) => setSeat(on, seat, member.id, key)) !== undefined) reload(); };
  const goes = wasDriver === null ? `Let ${name} go` : `Send ${name} back to the trucks`;
  return (
    <div className="scroll person">
      <header>
        <Face face={face} age={age} size={168} />
        <div>
          <h2>{name}, {age}</h2>
          <p>{roleName[role]}, at home in {cityName(homeCity)}.</p>
          <dl className="load">
            <dt>Wage</dt><dd>{exactMoney(wagePerHour)} per hour</dd>
            <dt>Finished trips</dt><dd>{trips}{carrier && knows > 0 && `, ${knows} with ${lowName(line.kind, carrier)}`}</dd>
          </dl>
          <p className="hint">Paid for the hours of a trip, and for nothing else.</p>
        </div>
      </header>
      {traits.length > 0 && (
        <section>
          <h3>What you know about {name}</h3>
          <ul className="traits">{traits.map((t) => <li key={t.id}>{t.text}</li>)}</ul>
        </section>
      )}
      <section>
        <h3>{kindOf[line.kind].name}</h3>
        {carrier ? (
          <Link to={{ panel: 'trucks', line: line.id, carrier: carrier.id }} className="their-vehicle">
            <CarrierSign kind={line.kind} number={carrier.number} />
            <span><b>{nameOf(line.kind, carrier)}</b>{memberState(member, line, now, cityName)}</span>
          </Link>
        ) : seats.length > 0 ? (
          <>
            <p>A hired person sits there now. {name} costs less, and gets to know the {kindOf[line.kind].low}.</p>
            <div className="buttons">{seats.map(({ carrier: c, seat }) => <button key={`${c.id}-${seat}`} type="button" className="action" aria-disabled={giving.isBusy} onClick={() => void sit(c.id, seat)}>Work on {nameOf(line.kind, c)}{seats.filter((s) => s.carrier === c).length > 1 && `, ${seatName[seat].toLowerCase()}`}</button>)}</div>
            <Failed failure={giving.failure} />
          </>
        ) : <p>{name} has no work now, because all seats are taken or on the way. That costs nothing.</p>}
      </section>
      {messages.length > 0 && (
        <section>
          <h3>What {name} says</h3>
          <ul className="crew-messages">{messages.slice(0, 5).map((m) => <li key={m.id}><div><p>{m.text}</p><small>{past(m.at)}</small></div></li>)}</ul>
        </section>
      )}
      <section>
        <h3>{wasDriver === null ? 'Part ways' : 'Back to the trucks'}</h3>
        {carrier?.trip ? <p className="hint">Not now, because {lowName(line.kind, carrier)} has a trip. Wait until it stands without a plan.</p>
          : <button type="button" className="plain" onClick={() => setAsking(true)}>{goes}</button>}
      </section>
      {isAsking && (
        <Confirm title={`${goes}?`} submit={goes} isBusy={leaving.isBusy} failure={leaving.failure} onSubmit={send} onClose={() => { setAsking(false); leaving.clear(); }}>
          <p>{wasDriver === null ? `${name} leaves your company and does not come back. It costs nothing, but a new job advert does.` : `${name} drives trucks again and keeps the licence as ${lowRole(role)}.`}{carrier && member.seat !== 'pupil' && ` A hired person takes the seat in ${lowName(line.kind, carrier)} from then on.`}</p>
        </Confirm>
      )}
    </div>
  );
}

/** One of them in the list. What somebody has just said stands below the name. */
export function CrewRow({ member, line, said, isChosen, now }: { member: Member; line: Line | undefined; said: string | undefined; isChosen: boolean; now: number }) {
  const cityName = useCityName();
  return (
    <li>
      <Link to={{ panel: 'people', member: member.id }} data-choice={`member-${member.id}`} aria-current={isChosen || undefined}>
        <Face face={member.face} age={member.age} size={48} />
        <span className="called">{member.name}</span>
        <span className="state">{memberState(member, line, now, cityName)}{said && <em className="just-said">{said}</em>}</span>
      </Link>
    </li>
  );
}
