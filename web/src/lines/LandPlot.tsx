import { clock, duration, exactMoney, money } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { about, realTime } from '../shop/words';
import { GroundPanel } from '../yards/PlotPanel';
import { TankStation } from '../yards/Station';
import type { BuildingLevel } from '../yard/plots';
import { energyAmount } from './careWords';
import { type LandPlace, orderEnergy } from './landApi';
import { landGround, type OwnLand, spotName } from './landWords';
import { reloadLines } from './useLines';
import { nameOf } from './words';

interface Props { own: OwnLand; place: LandPlace; balance: number | null; speed: number; now: number; onPreview: (view: { kind: string; level: BuildingLevel; site: null } | null) => void }

/** One place of an own land: what stands there, what it does, and what can be built. It is the panel of a yard. */
export function LandPlot({ own: { line, stop, land }, place, balance, speed, now, onPreview }: Props) {
  const ground = landGround(line, land);
  const { tank } = land;
  const unit = line.energy?.unit ?? 'l';
  return (
    <GroundPanel ground={ground} plot={{ ...place, plot: place.place }} title={place.kind ? stop.name : spotName(line.kind, place.place)} {...{ balance, speed, now, onPreview }}
      station={place.level > 0 && (place.kind === 'works' ? !land.isAsleep && <InWorks line={line} stop={land.stop} room={place.does?.carriers} now={now} /> : place.kind === 'office' && place.saved && <Saved saved={place.saved} speed={speed} van={line.vehicle ?? 'truck'} />)}
      tank={place.kind === 'tank' && tank && (
        <TankStation about={`energy-${land.id}`} tank={tank} now={now} text={(n) => energyAmount(n, unit)} perText={(cents) => `${exactMoney(cents)} for 100 ${unit}`} costs={(n) => (n * tank.offer.price) / 100}
          what={line.kind === 'train' ? 'current' : 'fuel'} order={async (amount, price, key) => { await orderEnergy(land.id, amount, price, key); await reloadLines(); return true; }} />
      )} />
  );
}

/** What the office has saved, in euros, because nobody can feel one percent. */
export const Saved = ({ saved: { amount, days }, speed, van }: { saved: NonNullable<LandPlace['saved']>; speed: number; van: string }) => (
  <section className="station">
    <h3>What it has saved</h3>
    <p className="station-tank"><b>{money(amount)}</b> {days === 1 ? 'since yesterday in the game' : <>in the last {days} game days, which are {about(realTime(days, speed))}</>}</p>
    <p className="hint">{amount > 0 ? `So much less have hired ${van}s cost you here.` : `It saves with each ${van} that you hire here.`}</p>
  </section>
);

/** Who stands in the own works now. */
export function InWorks({ line, stop, room, now }: Pick<OwnLand, 'line'> & { stop: string; /** So many have room in it at once. */ room?: number; now: number }) {
  const inside = line.carriers.filter((c) => c.inWorks && c.stop === stop);
  return (
    <section className="station">
      <h3>In it now</h3>
      {inside.length === 0 && <p className="hint">Nobody. Work that you order here begins at once.</p>}
      {room !== undefined && inside.length >= room && <p className="hint">It is full. Work on another one here costs the usual price until then.</p>}
      {inside.map((c) => <p key={c.id}><Link to={{ panel: 'trucks', line: line.id, carrier: c.id }} className="with-icon"><Icon name="wrench" />{nameOf(line.kind, c)}</Link>{c.busyUntil && c.busyUntil > now && <>, until {clock(c.busyUntil)}, for {duration(c.busyUntil - now)} more</>}</p>)}
    </section>
  );
}
