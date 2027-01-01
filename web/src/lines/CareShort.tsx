import '../care/care.css';
import { stateOf } from '../care/words';
import { StateMark } from '../care/Wear';
import { Gauge } from '../fuel/Tank';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import type { Carrier, Line } from './api';
import { energyAmount, partOf } from './careWords';

/** What is in its tank. A locomotive has none. */
export function TankPart({ line: { energy }, carrier: { tank } }: { line: Line; carrier: Carrier }) {
  if (!tank || !energy) return null;
  const text = (n: number) => energyAmount(n, energy.unit);
  return (
    <section className="tank-part" aria-label="Tank">
      <h3>Tank</h3>
      <Gauge label="Now" litres={tank.amount} tank={tank.size} text={text} />
      <p className="hint">A full tank is {text(tank.size)}.</p>
    </section>
  );
}

/** On the page of a carrier: how its parts are, and whether it needs the player. */
export function CareShort({ line, carrier }: { line: Line; carrier: Carrier }) {
  const { parts, due = [], dirt = 0 } = carrier;
  if (!parts) return null;
  const worst = Math.min(...Object.values(parts));
  const list = listText(due.map((p) => (p === 'check' ? 'the check' : partOf(line.kind, p, carrier.model).low)));
  return (
    <section className="care-part" aria-label="Care">
      <h3>Care</h3>
      <div className="care-short">
        {due.length > 0 ? <StateMark state={stateOf(worst) === 'worn' ? 'worn' : 'soon'} /> : <Icon name="wrench" />}
        <p><b>{due.length > 0 ? `${list.replace(/^./, (c) => c.toUpperCase())}: please look at it.` : 'All parts are good.'}</b><small>{dirt < 10 ? 'It is clean.' : dirt < 50 ? 'It is a little dirty.' : 'It is very dirty.'}</small></p>
      </div>
      <Link to={{ panel: 'trucks', line: line.id, carrier: carrier.id, isCare: true }} className="plain" data-choice={`care-${carrier.id}`}>Look after it</Link>
    </section>
  );
}
