import type { Disaster } from '../api';
import { progressOf } from './almanac';
import './almanac.css';

/** What all companies have brought together, for a drought or a border. */
export function HelpBar({ help: e, hint }: { help: Pick<Disaster, 'tonnes' | 'goalTonnes' | 'ownTonnes' | 'helpers'>; /** Which loads count, for somebody who has not helped yet. */ hint: string }) {
  const share = progressOf(e);
  return (
    <>
      <div className="help-bar" role="progressbar" aria-label="Help of all companies" aria-valuemin={0} aria-valuemax={e.goalTonnes} aria-valuenow={Math.min(e.tonnes, e.goalTonnes)}
        aria-valuetext={`${tonnesText(e.tonnes)} of ${tonnesText(e.goalTonnes)}`}><i style={{ transform: `scaleX(${share})` }} /></div>
      <p><b>{tonnesText(e.tonnes)}</b> of {tonnesText(e.goalTonnes)} delivered{share === 1 && ', the goal is reached'}. {e.ownTonnes > 0 ? `You brought ${tonnesText(e.ownTonnes)}.` : hint}</p>
      {e.helpers.length > 0 && <ol className="helpers" aria-label="Who helps most">{e.helpers.map((h) => <li key={h.company}><span>{h.company}</span> <b>{tonnesText(h.tonnes)}</b></li>)}</ol>}
    </>
  );
}

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
/** The number and its unit stay in one line. */
const tonnesText = (t: number) => `${whole.format(t)}\u00a0t`;
