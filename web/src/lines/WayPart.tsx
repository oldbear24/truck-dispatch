import { clock, money } from '../format';
import { Icon } from '../Icon';
import type { Line, LineQuote } from './api';
import { inOrder, modeText, modeTitle, modeWhat, stayLine, weatherOfWay } from './stayWords';
import './crew.css';

/** In a plan: the one choice for the way, and where it will stand still. All of it is known before, and all of it is in the price and the time. */
export function WayPart({ line, quote, onMode }: { line: Line; quote: LineQuote | null; onMode: (mode: string) => void }) {
  const way = quote?.way;
  if (!way) return null;
  const weather = weatherOfWay(way);
  return (
    <section className="energy-part way-part" aria-label="The way">
      <h3><Icon name="map" />The way</h3>
      <fieldset className="nights">
        <legend>{modeTitle(line.kind)}</legend>
        {inOrder(way.options).map((o) => {
          const { name } = modeText(line.kind, o.id);
          return (
            <label key={o.id}>
              <input type="radio" name="way-mode" className="sr-only" checked={way.mode === o.id} onChange={() => onMode(o.id)} />
              <b>{name}, {money(o.cost)}</b>
              <small>{modeWhat(line.kind, o.id, quote.nextAt !== undefined)} It arrives at {clock(o.arrivesAt)}{line.kind === 'train' ? '.' : `, and burns ${line.kind === 'plane' ? 'fuel' : 'diesel'} for ${money(o.burns)}.`}</small>
            </label>
          );
        })}
      </fieldset>
      {weather && <p>{weather}</p>}
      {way.stays.length > 0
        ? <ul className="stays">{way.stays.map((s, i) => <li key={i}>{stayLine(s)}</li>)}</ul>
        : <p className="hint">Nothing stops it on the way.</p>}
      {way.stays.length > 0 && <p className="hint">This is in the time and in the price already.</p>}
    </section>
  );
}
