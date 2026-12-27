import { useRef } from 'react';
import { getGoals } from '../api';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { goalLines } from './goals';
import './goals.css';

/** What a new player can try next. Nobody has to, and it goes away when everything is done. The trigger changes when a trip may have ended. */
export function GoalsCard({ trigger }: { trigger: unknown }) {
  const { data } = useLoaded(getGoals, trigger);
  const wasOpen = useRef(false);
  const lines = data ? goalLines(data) : [];
  const done = lines.filter((l) => l.isDone).length;
  if (done < lines.length) wasOpen.current = true;
  // Whoever has just reached the last goal still sees all ticks until the next visit.
  if (lines.length === 0 || !wasOpen.current) return null;
  const isAll = done === lines.length;
  return (
    <section className="card goals" aria-labelledby="goals">
      <h2 id="goals">First goals <small>{done} of {lines.length}</small></h2>
      {isAll && <p>All done. From here on, the road is yours.</p>}
      <ul>
        {lines.map((l) => (
          <li key={l.id} className={l.isDone ? 'is-done' : l.how ? 'is-next' : undefined}>
            <span className="tick">{l.isDone && <Icon name="done" />}</span>
            <span>{l.isDone && <span className="sr-only">Done: </span>}{l.title}{l.progress && <small> ({l.progress})</small>}</span>
            {l.how && <p>{l.how}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
