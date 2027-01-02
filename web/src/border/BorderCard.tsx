import type { Border } from '../api';
import { HelpBar } from '../almanac/HelpBar';
import { clock } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { useBorders, wordsFor } from './borders';
import './border.css';

/** What the cities at a border still need. It is on Home only as long as they need help. */
export function BorderCards() {
  return useBorders().filter((b) => b.state === 'building').map((b) => (
    <section key={b.region} className="card disaster border-card" aria-labelledby={`border-${b.region}`}>
      <h2 id={`border-${b.region}`}><Icon name="border" /> {wordsFor(b).title}</h2>
      <Missing border={b} />
      <p><Link to={{ panel: 'map', border: b.region }}>Show it on the map</Link></p>
    </section>
  ));
}

/** The bar, the own part, the best helpers, and until when it opens by itself. */
export function Missing({ border: b }: { border: Border }) {
  return (
    <>
      <HelpBar help={b} hint="Loads with a barrier count." />
      {b.opensAt !== null && <p className="hint">It opens by itself: {clock(b.opensAt)}.</p>}
    </>
  );
}

/** The words of the server on the sign, with everybody who has helped. */
export function Welcome({ sign }: { sign: NonNullable<Border['sign']> }) {
  return (
    <div className="border-sign">
      <p>{sign.text}</p>
      {sign.companies.length > 0 && <ul>{sign.companies.map((c) => <li key={c}>{c}</li>)}</ul>}
    </div>
  );
}
