import { Fragment } from 'react';
import { useNames } from '../cities';
import { clock } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import type { Carrier, Line } from './api';
import { dayDepth, depthName, lockText, riverText } from './river';
import type { RiverMap } from './riverApi';
import './river.css';
import { laneOf, nameOf } from './words';

interface Props {
  line: Line;
  river: RiverMap | null;
  error: Error | null;
  onRetry: () => void;
  boat: Carrier | undefined;
  /** The water that the boat needs, as the server says. Null until it is known. */
  needsCm: number | null;
  /** How it is loaded in that number: on a trip, in a plan, or empty. */
  as: 'trip' | 'plan' | 'empty';
  /** When it comes past the shallow place on its trip. Null without a trip, and after that. */
  crossesAt: number | null;
  day: number;
  onDay: (day: number) => void;
}
const dayName = ['Today', 'Tomorrow', 'In 2 game days', 'In 3 game days'] as const;

/** Beside the map: whether the river is deep enough for one boat, on each day that one can know. */
export function RiverPanel({ line, river, error, onRetry, boat, needsCm, as, crossesAt, day, onDay }: Props) {
  const names = useNames();
  const shown = river?.days[day] ?? river?.days[0];
  const locks = river && shown ? river.locks.filter((l) => l.isAlways || shown.isLockNeeded) : [];
  return (
    <aside className="beside details car-drive river-panel" aria-label="The water of the river" tabIndex={-1}>
      <header>
        <p>{laneOf(line, names)}</p>
        <h2>The water of the river</h2>
        <button type="button" className="quiet" title="Close (Escape)" onClick={() => leave({ panel: 'map' })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div className="scroll">
        {error && <Trouble what="The river" isOld={river !== null} error={error} onRetry={onRetry} />}
        {!river && !error && <p className="hint" role="status">Looking at the river…</p>}
        {line.carriers.length > 1 && (
          <div className="river-boats" role="group" aria-label="For which boat?">
            {line.carriers.map((c) => <Link key={c.id} to={{ panel: 'map', water: line.id, carrier: c.id }} aria-current={c.id === boat?.id || undefined}>{nameOf(line.kind, c)}</Link>)}
          </div>
        )}
        {!boat && <p className="hint">You have no boat on this river yet.</p>}
        {boat && needsCm !== null && <p>{nameOf(line.kind, boat)} needs <b>{needsCm} cm</b> of water{as === 'trip' ? ' as it is loaded now' : as === 'plan' ? ' with the loads that you have chosen' : ' without a load. With loads, it lies deeper'}.{crossesAt !== null && river && ` It comes past ${river.shallow.name} at ${clock(crossesAt)}.`}</p>}
        {river && needsCm !== null && shown && (
          <>
            <fieldset className="river-days">
              <legend>On which day?</legend>
              {river.days.map((d, i) => {
                const depth = dayDepth(d, river, needsCm);
                return (
                  <label key={d.day}>
                    <input type="radio" name="river-day" className="sr-only" checked={d === shown} onChange={() => onDay(i)} />
                    <b>{dayName[i] ?? `From ${clock(d.startsAt)}`}</b>
                    <span className={`is-${depth}`}>{d.isFlood ? 'Flood' : depthName[depth]}</span>
                  </label>
                );
              })}
            </fieldset>
            <p aria-live="polite">{riverText(shown, river, needsCm)}</p>
            <ul className="river-legend" aria-label="What the colours mean">
              {(['deep', 'just', 'shallow'] as const).map((d) => <li key={d} className={`is-${d}`}>{depthName[d]}</li>)}
            </ul>
            <p className="hint">The place near {river.shallow.name} decides, with {shown.cm} cm. Everywhere else the river is deeper, and the colours only show about how it is there.</p>
            {locks.length > 0 && (
              <section>
                <h3>Locks</h3>
                <dl className="load">{locks.map((l) => <Fragment key={l.name}><dt>{l.name}</dt><dd>{lockText(l)}</dd></Fragment>)}</dl>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
