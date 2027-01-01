import type { Yard } from '../api';
import { useCityName } from '../cities';
import { duration } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Asleep } from './Books';
import { wayOf } from './sites';
import type { YardKey, YardNews } from './useYardNews';
import { newsText, plotLine } from './words';
import './yards.css';

/** Before the company has this much, nobody talks about building. In cents. */
const firstBuilding = 1_500_000;

/** All plots of a yard as a list. It does the same as a tap on the picture, for keyboards, screen readers and devices without 3D. */
export function YardCard({ yard, count, trucks, balance, now }: { yard: Yard; /** How many yards the company has. */ count: number; /** How many trucks, without vans. */ trucks: number; balance: number | null; now: number }) {
  const cityName = useCityName();
  const { isHome, id, plots, growsSince, growsUntil } = yard;
  const at = { panel: 'home', ...(!isHome && { yard: id }) } as const;
  const isGrowing = growsUntil !== null && growsUntil > now;
  const isEmpty = plots.every((p) => !p.kind);
  return (
    <section className="card yard-card">
      <h2>{count > 1 ? `Your yard in ${cityName(yard.city)}` : 'Your yard'}</h2>
      {yard.site && <p className="hint">{yard.site.name}, {wayOf(yard.site)}</p>}
      {yard.isAsleep && <Asleep />}
      {isHome && isEmpty && trucks < 2 && <p className="hint">Here you can build a workshop, a warehouse and more. A second truck brings more, so get that one first.</p>}
      {isHome && isEmpty && trucks > 1 && (balance ?? 0) >= firstBuilding && <p className="hint">You have enough money for a first building. Choose a free place here or in the picture. You see everything before you pay.</p>}
      <ol>
        {plots.map((p) => {
          const { title, state } = plotLine(p);
          return (
            <li key={p.plot}>
              <Link to={{ ...at, plot: p.plot }} data-choice={`plot-${p.plot}`} className={p.kind ? 'plot-link' : 'plot-link is-free'}>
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
      {isGrowing && <div className="yard-grows"><span>The yard gets larger</span> <span className="when">{duration(growsUntil - now)}</span><Built site={{ startedAt: growsSince ?? now, endsAt: growsUntil }} now={now} /></div>}
      <div className="yard-ways">
        <Link to={{ ...at, isDecor: true }} data-choice="decor" className="plain">Decorate</Link>
        <Link to={{ panel: 'home', isLand: true }} data-choice="land" className="plain">Your land</Link>
        {yard.site && <Link to={{ panel: 'map', yard: id }} className="plain">Show on the map</Link>}
      </div>
    </section>
  );
}

/** What was finished while the player was away or on another page. */
export function YardNewsCard({ news, onSeen }: { news: YardNews[]; onSeen: (yard: YardKey) => void }) {
  const cityName = useCityName();
  if (!news.length) return null;
  const [first] = news as [YardNews];
  return (
    <section className="card yard-news" role="status">
      <h2>{news.length === 1 ? newsText(first) : first.place ? 'News from your land' : 'News from your yard'}</h2>
      {news.length > 1 && <ul>{news.map((n) => <li key={JSON.stringify(n)}>{newsText(n)}</li>)}</ul>}
      <p className="hint">{first.place ? `At ${first.place}` : `In ${cityName(first.city)}`}. The workers are proud of it.</p>
      <button type="button" className="plain" onClick={() => onSeen(first.yard)}>Well done</button>
    </section>
  );
}

/** How far a building site has come. */
export function Built({ site: { startedAt, endsAt }, now }: { site: { startedAt: number; endsAt: number }; now: number }) {
  const share = Math.max(0, Math.min(1, (now - startedAt) / Math.max(1, endsAt - startedAt)));
  return <span className="progress"><i style={{ transform: `scaleX(${share.toFixed(4)})` }} /></span>;
}
