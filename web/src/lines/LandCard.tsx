import { useCityName } from '../cities';
import { duration } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Asleep } from '../yards/Books';
import type { Dressed } from '../yards/DecorPanel';
import { plotLine } from '../yards/words';
import { Built } from '../yards/YardCard';
import '../yards/yards.css';
import { dressLand } from './landApi';
import type { DecorItem, DecorSlot } from '../yard/decor/catalogue';
import { yardRules } from '../yard/decor/rules';
import { landItemName, landSlotName, landSlots } from '../yard/decor/landSpots';
import { forWhom, type OwnLand, landGround, landHome, sizeOfLand, spotName } from './landWords';
import { reloadLines } from './useLines';

/** All places of an own land as a list, as the card of a yard has its plots. */
export function LandCard({ own: { line, stop, land, isShared }, now }: { own: OwnLand; now: number }) {
  const cityName = useCityName();
  const ground = landGround(line, land);
  const isGrowing = land.growsUntil !== null && land.growsUntil > now;
  return (
    <section className="card yard-card">
      <h2>Your land at {stop.name}</h2>
      <p className="hint">{sizeOfLand[land.size]} for {forWhom(line, isShared, cityName)}</p>
      {land.isAsleep && <Asleep />}
      <ol>
        {land.places.map((p) => {
          const { title, state } = plotLine(p, ground.name);
          const where = spotName(line.kind, p.place);
          return (
            <li key={p.place}>
              <Link to={{ ...landHome(land.stop, line.id), spot: p.place }} data-choice={`spot-${p.place}`} className={p.kind ? 'plot-link' : 'plot-link is-free'}>
                <Icon name={p.kind ? ground.icon(p.kind) : 'in'} />
                <span className="called">{!p.kind && Number.isNaN(Number(p.place)) ? where : title}</span>
                <span className="when">{p.site ? duration(p.site.endsAt - now) : ''}</span>
                <span className="state"><span className="sr-only">{where}. </span>{p.kind || !Number.isNaN(Number(p.place)) ? state : 'Free, look what it brings'}</span>
                {p.site && <Built site={p.site} now={now} />}
              </Link>
            </li>
          );
        })}
      </ol>
      {isGrowing && <div className="yard-grows"><span>The land gets larger</span> <span className="when">{duration(land.growsUntil! - now)}</span><Built site={{ startedAt: land.growsSince ?? now, endsAt: land.growsUntil! }} now={now} /></div>}
      <div className="yard-ways">
        <Link to={{ ...landHome(land.stop, line.id), isDecor: true }} data-choice="decor" className="plain">Decorate</Link>
        <Link to={{ panel: 'home', isLand: true }} data-choice="land" className="plain">Your land</Link>
        <Link to={{ panel: 'map', city: stop.city }} className="plain">Show on the map</Link>
      </div>
    </section>
  );
}
/** For the panel that decorates a yard, too. */
export const dressedLand = ({ line, stop, land }: OwnLand): Dressed<DecorSlot, DecorItem> => ({
  rules: yardRules, label: 'Decorate your land',
  key: `land-look-${land.id}`, home: landHome(stop.id, line.id), title: `Your land at ${stop.name}`, look: land.look, owned: land.owned, groups: [{ slots: landSlots(land.size) }], slotName: landSlotName, itemName: landItemName, empty: (slot) => (slot === 'sign' ? 'Simple sign' : undefined),
  dress: async (...wish) => { await dressLand(land.id, ...wish); await reloadLines(); return true; },
});
