import type { Yard } from '../api';
import { money } from '../format';
import { Link } from '../Link';
import './service.css';
import { type Service, callTitle, freeFor, keepsOf, openCalls } from './service';

/** On Home: somebody waits for help, and a service truck has time. */
export function CallCard({ service, yards, now }: { service: Service; yards: Yard[]; now: number }) {
  const calls = openCalls(service.calls, now).filter((c) => freeFor(c, service.trucks, now));
  const yard = yards.find((y) => y.id === calls[0]?.yardId);
  const plot = yard?.plots.find((p) => p.kind === 'workshop')?.plot;
  if (!yard || !plot) return null;
  return (
    <section className="card call-card">
      <h2>{calls.length === 1 ? 'Somebody needs help' : `${calls.length} calls for help`}</h2>
      <ul>
        {calls.map((c) => <li key={c.id}><b>{callTitle(c)}</b><b className="amount">{money(keepsOf(c))}</b><span>{c.near && `Near ${c.near}, `}{c.km} km</span></li>)}
      </ul>
      <Link to={{ panel: 'home', ...(!yard.isHome && { yard: yard.id }), plot }} className="plain">Go to the workshop</Link>
    </section>
  );
}
