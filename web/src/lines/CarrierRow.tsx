import { Link } from '../Link';
import type { Carrier, Line } from './api';
import { CarrierSign } from './CarrierSign';
import { doingOf } from './doing';
import { nameOf } from './words';

/** A train, a plane or a boat in the card "Your vehicles", as a truck stands there. */
export function CarrierRow({ line, carrier, now }: { line: Line; carrier: Carrier; now: number }) {
  const { when, isBad, state, cargo, share, next } = doingOf(line, carrier, now);
  return (
    <li>
      <Link to={{ panel: 'trucks', carrier: carrier.id }} className="card-main">
        <CarrierSign kind={line.kind} number={carrier.number} />
        <span className="called">{nameOf(line.kind, carrier)}</span>
        <span className={isBad ? 'when is-bad' : 'when'}>{when}</span>
        <span className="state">{state}</span>
        <span className="cargo">{cargo}</span>
        {share !== null && <span className="progress" role="img" aria-label={`${Math.round(share * 100)} percent of the way`}><i style={{ transform: `scaleX(${share})` }} /></span>}
      </Link>
      {next && <Link to={next.to} className={next.isMain ? 'action' : 'plain'}>{next.text}</Link>}
    </li>
  );
}
