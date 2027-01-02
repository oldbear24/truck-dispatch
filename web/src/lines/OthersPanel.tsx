import { Fragment } from 'react';
import { clock, duration } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import type { Line } from './api';
import { lineFor } from './carrier';
import { leftText, onLine, type Other, otherFacts, otherIn, otherName, otherWay, wayText } from './others';
import type { Movement } from './traffic';
import './ride.css';
import { useNames } from '../cities';
import { byKind, kindOf, kindsText, laneOf } from './words';

interface Props {
  /** The lines whose traffic is known. */
  lines: readonly Line[];
  traffic: ReadonlyMap<Line['id'], readonly Movement[]>;
  /** The chosen one, as long as it is there. */
  other: Other | undefined;
  /** Somebody was chosen, and has arrived or was never there. */
  isGone: boolean;
  quick: number;
  now: number;
}

/** Beside the map: one of the others, or all of them, so that one also finds them without a mouse. */
export function OthersPanel({ lines, traffic, other, isGone, quick, now }: Props) {
  return (
    <aside className="beside details car-drive others-panel" aria-label={other ? otherName(other.movement) : 'Others on the lines'} tabIndex={-1}>
      <header>
        <p>{other ? wayText(otherWay(other.movement, other.line)) : 'On the lines now'}</p>
        <h2>{other ? otherName(other.movement) : `${kindsText(lines)} of others`}</h2>
        <button type="button" className="quiet" title="Close (Escape)" onClick={() => leave({ panel: 'map' })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div className="scroll">
        {other ? <About {...other} quick={quick} now={now} /> : (
          <>
            {isGone && <p className="hint" role="status">This one has arrived, or is not on its way yet. Choose another one.</p>}
            <p className="hint">Tap a grey point on the map, or choose here. You can ride along with all of them.</p>
            {byKind(lines).map(({ kind, lines: own, hasMore }) => (
              <Fragment key={kind}>
                {hasMore && <h3 className="fleet-kind">{kindOf[kind].name}s</h3>}
                {own.map((line) => <OnLine key={line.id} isOpen={lines.length === 1} line={line} hasLane={hasMore} all={onLine(traffic.get(line.id), now)} quick={quick} now={now} />)}
              </Fragment>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

function About({ line, movement, quick, now }: Other & { quick: number; now: number }) {
  const { does, arrivesAt } = otherFacts(movement, line, now, quick, null);
  const left = leftText(movement, lineFor(line, movement.isSheltered), now);
  return (
    <>
      <p>{does}.</p>
      <dl className="load">
        {arrivesAt && <><dt>There at</dt><dd>{clock(arrivesAt)}, in {duration(arrivesAt - now)}</dd></>}
        {left && <><dt>Still to go</dt><dd>{left}</dd></>}
      </dl>
      <div className="buttons">
        <Link to={{ panel: 'map', other: otherIn(line.id, movement.id), isRide: true }} className="action">Ride along</Link>
        <Link to={{ panel: 'map', isOthers: true }} className="quiet">All others</Link>
      </div>
    </>
  );
}

function OnLine({ line, all, quick, now, isOpen, hasLane }: { line: Line; /** Its heading says the kind, so this one only says the line. */ hasLane: boolean; all: readonly Movement[]; quick: number; now: number; isOpen: boolean }) {
  const names = useNames();
  const { icon, name } = kindOf[line.kind];
  return (
    <details open={isOpen}>
      <summary><Icon name={icon} /><b>{hasLane ? laneOf(line, names) : `${name}s`}</b> <small>{all.length}</small></summary>
      {all.length === 0 ? <p className="hint">Nobody else is there now.</p> : (
        <ul>
          {all.map((m) => {
            const { does, arrivesAt } = otherFacts(m, line, now, quick, null);
            return (
              <li key={m.id}>
                <Link to={{ panel: 'map', other: otherIn(line.id, m.id) }} data-choice={`other-${otherIn(line.id, m.id)}`}><b>{otherName(m)}</b><span>{does}{arrivesAt && `, there at ${clock(arrivesAt)}`}</span></Link>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}
