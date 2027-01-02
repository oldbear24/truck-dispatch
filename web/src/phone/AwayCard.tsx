import type { Truck } from '../api';
import { useCityName } from '../cities';
import { waitsForStep } from '../fleet';
import { past, roundChange } from '../format';
import { Link } from '../Link';
import { awayFor, list, tripsText } from './away';
import './phone.css';
import type { Absence } from './useAway';

/** What happened while the player was not here, and which vehicles wait for a decision now. */
export function AwayCard({ absence: { away, onDone }, fleet }: { absence: Absence; fleet: Truck[] }) {
  const cityName = useCityName();
  if (!away) return null;
  const waiting = fleet.filter((t) => !t.trip && !waitsForStep(t));
  return (
    <section className="card away" aria-labelledby="away">
      <h2 id="away">While you were away</h2>
      <p className="away-time">{awayFor(away.until - away.from)}, since {past(away.from).replace(/^T/, 't')}</p>
      <p className={away.money < 0 ? 'away-money is-bad' : 'away-money'}>{roundChange(away.money)} <small>on your account</small></p>
      <p>{tripsText(away)}{away.firstVisits.length > 0 && ` First visit to ${list(away.firstVisits.map(cityName))}.`}</p>
      {waiting.length > 0 && <p>{list(waiting.map((t) => t.name))} {waiting.length === 1 ? 'waits' : 'wait'} for a load now.</p>}
      <div className="phone-buttons">
        <button type="button" className="plain" onClick={(e) => {
          e.currentTarget.closest<HTMLElement>('[data-panel]')?.focus();
          onDone(away);
        }}>Got it</button>
        {away.trips > 0 && <Link to={{ panel: 'trips' }} className="quiet">See the trips</Link>}
      </div>
    </section>
  );
}
