import { useState } from 'react';
import { Failed } from '../Failed';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { Face } from '../people/Face';
import type { Carrier, Line } from './api';
import { type Crew, type Member, type SeatOf, type SeatOnTrip, setSeat } from './crewApi';
import { fitting, lineOfMember, memberState, seatName } from './crewWords';
import './crew.css';
import { useCityName } from '../cities';
import { useCrew, reloadCrew } from './useCrew';
import { reloadLines, useLines } from './useLines';

/** On the page of a carrier: who sits in it, or who is on board now. */
export function CrewSeats({ line, carrier, now }: { line: Line; carrier: Carrier; now: number }) {
  const { crew } = useCrew();
  if (!carrier.crew) return null;
  const aboard = carrier.trip?.crew;
  return (
    <section className="crew-seats" aria-label="Crew">
      <h3>{aboard && carrier.trip?.state === 'underway' ? 'On board' : 'Crew'}</h3>
      <ul className="seats">
        {(aboard ?? carrier.crew).map((s) => <SeatLine key={s.seat} line={line} carrier={carrier} seat={s} crew={crew} now={now} />)}
      </ul>
      {carrier.trip && <p className="hint">People can change seats only while it stands without a plan.</p>}
      <Link to={{ panel: 'people' }} className="plain" data-choice="crew">Your people</Link>
    </section>
  );
}

const isOnTrip = (s: SeatOf | SeatOnTrip): s is SeatOnTrip => 'name' in s;

function SeatLine({ line, carrier, seat, crew, now }: { line: Line; carrier: Carrier; seat: SeatOf | SeatOnTrip; crew: Crew | null; now: number }) {
  const lines = useLines();
  /** Somebody of the same job can work on another line. */
  const lineFor = (m: Member) => (lines ? lineOfMember(lines.lines, m) : line);
  const cityName = useCityName();
  const [chosen, setChosen] = useState<number | null | undefined>(undefined);
  const { run, isBusy, failure } = useDecision(`seat-${carrier.id}-${seat.seat}`);
  const member = crew?.members.find((m) => m.id === seat.member);
  const who = isOnTrip(seat) && seat.name !== null ? { name: seat.name, face: seat.face ?? 0, age: seat.age ?? 40 } : member;
  // Nobody can be put there or taken away from there: the lessons are for one person.
  const place = seat.seat;
  const isPupil = place === 'pupil';
  const people = crew && !isPupil ? fitting(crew, seat.role).filter((m) => m.id !== seat.member) : [];
  // That somebody works here says the seat already.
  const isWaiting = member && ((member.readyAt ?? 0) > now || (member.restedAt ?? 0) > now);
  const canChange = !isPupil && carrier.trip === null && (people.length > 0 || seat.member !== null);
  const wanted = chosen === undefined ? seat.member : chosen;
  const change = async () => {
    if (isBusy || place === 'pupil' || await run([place, wanted], (key) => setSeat(carrier.id, place, wanted, key)) === undefined) return;
    setChosen(undefined);
    void reloadLines();
    void reloadCrew();
  };
  return (
    <li>
      {who ? <Face face={who.face} age={who.age} size={40} /> : <span className="no-face" aria-hidden="true" />}
      <div>
        <small>{seatName[seat.seat]}</small>
        <b>{who ? who.name : seat.member === null ? 'A hired person' : 'Your own person'}</b>
        {isWaiting && !carrier.trip && <small>{memberState(member, lineFor(member), now, cityName)}</small>}
        {canChange && (
          <div className="seat-change">
            <select aria-label={`${seatName[seat.seat]}: who`} value={wanted ?? ''} disabled={isBusy} onChange={(e) => setChosen(e.target.value === '' ? null : Number(e.target.value))}>
              <option value="">A hired person</option>
              {member && <option value={member.id}>{member.name}</option>}
              {people.map((m) => <option key={m.id} value={m.id}>{m.name}. {memberState(m, lineFor(m), now, cityName)}</option>)}
            </select>
            {wanted !== seat.member && <button type="button" className="action" aria-disabled={isBusy} onClick={change}>{isBusy ? 'One moment…' : 'Change'}</button>}
          </div>
        )}
        <Failed failure={failure} />
      </div>
    </li>
  );
}
