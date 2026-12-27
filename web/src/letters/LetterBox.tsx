import type { Freight, Letter } from '../api';
import { money, past } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { type FirstStep, unreadOf } from './letters';
import './letters.css';

/** All letters that have arrived, to read them again. */
export function LetterBox({ letters, onOpen }: { letters: Letter[]; onOpen: (l: Letter) => void }) {
  const unread = unreadOf(letters).length;
  return (
    <section className="card letter-box">
      <h2>Grandfather's letters {unread > 0 && <b className="count" aria-label={`${unread} new`}>{unread}</b>}</h2>
      <ul>
        {letters.map((l) => (
          <li key={l.id}>
            <button type="button" className={l.read ? undefined : 'is-unread'} onClick={() => onOpen(l)}>
              <Icon name={l.read ? 'letterRead' : 'letter'} />
              <span>{!l.read && <span className="sr-only">New: </span>}{l.title}</span>
              <small>{past(l.at)}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The first minutes of a new company: the letter, and then the trip that it is about. The rest of the page works as always. */
export function FirstStepCard({ step, first, onOpen }: { step: FirstStep; first?: Letter; onOpen: (l: Letter) => void }) {
  if (step.kind === 'letter') {
    return (
      <section className="card first-step">
        <Envelope />
        <div>
          <h2>A letter from your grandfather</h2>
          <p className="hint">He left you an old truck, an old van and a box of letters.</p>
        </div>
        <button type="button" className="action" onClick={() => onOpen(step.letter)}>Open the letter</button>
      </section>
    );
  }
  return (
    <section className="card first-step">
      <div className="is-wide">
        <h2>Mr. Novák waits for his boxes</h2>
        <p className="hint">A few minutes for your first trip. He lives in the next street and pays {money(step.load.reward)} at once.</p>
      </div>
      <TrainingLink load={step.load} />
      {first && <button type="button" className="quiet" onClick={() => onOpen(first)}>Read the letter again</button>}
    </section>
  );
}

const TrainingLink = ({ load }: { load: Freight }) => (
  <Link to={{ panel: 'freight', offer: load.id, vehicle: load.vehicle }} className="action">Bring him the boxes</Link>
);

const Envelope = () => (
  <svg className="envelope" viewBox="0 0 80 56" aria-hidden="true">
    <rect className="back" x="1.5" y="1.5" width="77" height="53" rx="3" />
    <path className="fold" d="M2 54l28-26M78 54L50 28" />
    <path className="flap" d="M2 3l38 31L78 3" />
    <circle className="seal" cx="40" cy="31" r="7.5" />
  </svg>
);
