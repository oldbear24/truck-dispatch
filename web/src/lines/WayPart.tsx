import { useMemo } from 'react';
import { useNames } from '../cities';
import { clock, duration, kilometres, money } from '../format';
import { Icon } from '../Icon';
import type { Line, LineQuote, LineStop } from './api';
import { courseOf } from '../ferry/words';
import { bestText, heightText, sureOf } from './side';
import { SideView } from './SideView';
import { inOrder, modeText, modeTitle, modeWhat, stayLine, weatherOfWay } from './stayWords';
import './crew.css';

/** In a plan: the one choice for the way, and where it will stand still. All of it is known before, and all of it is in the price and the time. */
export function WayPart({ line, quote, onMode, from, to }: { line: Line; quote: LineQuote | null; onMode: (mode: string) => void; /** Of a flight, for its picture from the side. */ from?: LineStop; to?: LineStop }) {
  const way = quote?.way;
  const names = useNames();
  // The plan is drawn again each second, and the picture only when something in it is new.
  const heights = useMemo(() => (way?.options ?? []).flatMap(({ id, high }) => (high ? [{ id, high }] : [])).toSorted((a, b) => a.high - b.high), [way]);
  if (!way) return null;
  const hasSky = !!way.air?.length && heights.length > 0 && !!from && !!to;
  const weather = weatherOfWay(way);
  return (
    <section className="energy-part way-part" aria-label="The way">
      <h3><Icon name="map" />The way</h3>
      {hasSky && <SideView air={way.air!} heights={heights} chosen={way.mode} course={courseOf(from.at, to.at)} start={names.city(from.city)} goal={names.city(to.city)} onChoose={onMode} />}
      {hasSky && sureOf(way.air!) && <p className="hint">{sureOf(way.air!)}</p>}
      {hasSky && way.best && <p>{bestText(modeText(line.kind, way.best.mode).name, way.best.why)}</p>}
      <fieldset className="nights">
        <legend>{modeTitle(line.kind)}</legend>
        {inOrder(way.options).map((o) => {
          const { name } = modeText(line.kind, o.id);
          return (
            <label key={o.id}>
              <input type="radio" name="way-mode" className="sr-only" checked={way.mode === o.id} onChange={() => onMode(o.id)} />
              <b>{name}, {money(o.cost)}</b>
              <small>{o.high && o.wind != null ? heightText({ high: o.high, wind: o.wind, iceMeters: o.iceMeters ?? 0 }) : modeWhat(line.kind, o.id, quote.nextAt !== undefined)} It arrives at {clock(o.arrivesAt)}{line.kind === 'train' ? '.' : `, and burns ${line.kind === 'plane' ? 'fuel' : 'diesel'} for ${money(o.burns)}.`}</small>
            </label>
          );
        })}
      </fieldset>
      {weather && !hasSky && <p>{weather}</p>}
      {!!way.ice?.price && <p>The ice on its wings costs {money(way.ice.price)} for {kilometres(way.ice.meters)}. That is in the price already.</p>}
      {!!way.stormMs && <p>It flies round a thunderstorm, and that takes {duration(way.stormMs)}.</p>}
      {way.stays.length > 0
        ? <ul className="stays">{way.stays.map((s, i) => <li key={i}>{stayLine(s)}</li>)}</ul>
        : <p className="hint">Nothing stops it on the way.</p>}
      {way.stays.length > 0 && <p className="hint">This is in the time and in the price already.</p>}
    </section>
  );
}
