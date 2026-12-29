import type { Yard } from '../api';
import { duration } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { plotLine } from './words';
import './yards.css';

/** All plots of a yard as a list. It does the same as a tap on the picture, for keyboards, screen readers and devices without 3D. */
export function YardCard({ yard, now }: { yard: Yard; now: number }) {
  return (
    <section className="card yard-card">
      <h2>Your yard</h2>
      <ol>
        {yard.plots.map((p) => {
          const { title, state } = plotLine(p);
          return (
            <li key={p.plot}>
              <Link to={{ panel: 'home', plot: p.plot }} data-choice={`plot-${p.plot}`} className={p.kind ? 'plot-link' : 'plot-link is-free'}>
                <Icon name={p.kind ?? 'in'} />
                <span className="called">{title}</span>
                <span className="when">{p.site ? duration(p.site.endsAt - now) : ''}</span>
                <span className="state"><span className="sr-only">Plot {p.plot}. </span>{state}</span>
                {p.site && <Built site={p.site} now={now} />}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** How far a building site has come. */
export function Built({ site: { startedAt, endsAt }, now }: { site: { startedAt: number; endsAt: number }; now: number }) {
  const share = Math.max(0, Math.min(1, (now - startedAt) / Math.max(1, endsAt - startedAt)));
  return <span className="progress"><i style={{ transform: `scaleX(${share.toFixed(4)})` }} /></span>;
}
