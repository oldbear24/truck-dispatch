import type { DriverMessage } from '../api';
import { duration } from '../format';
import { Face } from '../people/Face';
import './mail.css';
import { MailLink } from './MailLink';
import { headline, inOrder, isWaiting } from './words';

/** On Home: every driver who waits for an answer. */
export function MailCard({ list, now }: { list: DriverMessage[] | null; now: number }) {
  const open = inOrder(list ?? [], now).filter((m) => isWaiting(m, now));
  if (!open.length) return null;
  return (
    <section className="card mail-card" aria-labelledby="mail-card">
      <h2 id="mail-card">{open.length === 1 ? 'A driver needs an answer' : `${open.length} drivers need an answer`}</h2>
      <ul>
        {open.map((m) => (
          <li key={m.id}>
            <Face face={m.driver.face} age={m.driver.age} size={44} />
            <p><b>{headline(m)}</b> {m.near && `Near ${m.near}, `}{duration(m.until - now)} left</p>
          </li>
        ))}
      </ul>
      <MailLink className="action">{open.length === 1 ? 'Answer' : 'Read and answer'}</MailLink>
    </section>
  );
}
