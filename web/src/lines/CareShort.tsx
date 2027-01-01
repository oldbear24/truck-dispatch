import '../care/care.css';
import { stateOf } from '../care/words';
import { StateMark } from '../care/Wear';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import type { Carrier, Line } from './api';
import { energyAmount, energyName, partOf } from './careWords';

/** On the page of a carrier: how its parts are, whether it needs the player, and what is in its tank. */
export function CareShort({ line, carrier }: { line: Line; carrier: Carrier }) {
  const { parts, due = [], dirt = 0, tank } = carrier;
  if (!parts) return null;
  const worst = Math.min(...Object.values(parts));
  const list = listText(due.map((p) => (p === 'check' ? 'the check' : partOf(line.kind, p).low)));
  return (
    <section className="line-card" aria-label="Care">
      <h3>Care</h3>
      <div className="care-short">
        {due.length > 0 ? <StateMark state={stateOf(worst) === 'worn' ? 'worn' : 'soon'} /> : <Icon name="wrench" />}
        <p><b>{due.length > 0 ? `${list.replace(/^./, (c) => c.toUpperCase())}: please look at it.` : 'All parts are good.'}</b><small>{dirt < 10 ? 'It is clean.' : dirt < 50 ? 'It is a little dirty.' : 'It is very dirty.'}</small></p>
      </div>
      {tank && line.energy && <dl className="load"><dt>{energyName(line.energy.unit)} in the tank</dt><dd>{energyAmount(tank.amount, line.energy.unit)} of {energyAmount(tank.size, line.energy.unit)}</dd></dl>}
      <Link to={{ panel: 'lines', line: line.id, carrier: carrier.id, isCare: true }} className="plain" data-choice={`care-${carrier.id}`}>Look after it</Link>
    </section>
  );
}
