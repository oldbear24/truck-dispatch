import { clock, duration, money } from '../format';
import { Icon } from '../Icon';
import type { LineQuote } from './api';
import type { SeatOf } from './crewApi';
import { nightText, savesText, seatName, seatText } from './crewWords';
import './crew.css';
import { useCrew } from './useCrew';

interface Night { atAnchor: boolean; /** What the other way would be like. Null until the server has said it. */ other: LineQuote | null; onChange: (atAnchor: boolean) => void }

/** In a plan: who goes, and what that costs. A boat can also sleep at night. */
export function CrewPart({ quote, seats: own = [], night }: { quote: LineQuote | null; /** Who sits where as a rule, also if that person cannot go now. */ seats?: readonly SeatOf[]; night?: Night }) {
  const { crew } = useCrew();
  if (!quote?.crew) return null;
  const { seats, ownAt } = quote.crew;
  const saves = savesText(quote.crew);
  return (
    <section className="energy-part crew-part" aria-label="Crew">
      <h3><Icon name="people" />Crew</h3>
      <dl className="load">
        {seats.map((s) => {
          const { text, isBad } = seatText(s, crew?.members.find((m) => m.id === (s.member ?? (s.why ? own.find((o) => o.seat === s.seat)?.member : null))));
          return <div key={s.seat}><dt>{seatName[s.seat]}</dt><dd className={isBad ? 'is-bad' : undefined}>{text}</dd></div>;
        })}
      </dl>
      {saves && <p>{saves}</p>}
      {ownAt !== null && <p className="hint">From {clock(ownAt)} on, all of your own people can go.</p>}
      {night && (
        <fieldset className="nights">
          <legend>The night</legend>
          {[false, true].map((way) => {
            const q = night.atAnchor === way ? quote : night.other;
            return (
              <label key={String(way)}>
                <input type="radio" name="night" className="sr-only" checked={night.atAnchor === way} onChange={() => night.onChange(way)} />
                <b>{way ? 'At anchor' : 'Day and night'}{q && `, ${money(q.cost)}`}</b>
                <small>{nightText(way, q?.crew?.atAnchorMs ?? 0)}{q && ` It arrives at ${clock(q.arrivesAt)}, after ${duration(q.arrivesAt - q.departsAt)}.`}</small>
              </label>
            );
          })}
        </fieldset>
      )}
    </section>
  );
}
