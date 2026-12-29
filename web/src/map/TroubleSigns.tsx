import type { Map as MapLibre } from 'maplibre-gl';
import type { Trouble } from '../api';
import { clock, duration } from '../format';
import { troubleName } from '../road/causes';
import '../road/road.css';
import { Pin } from './Pin';
import { PinCard } from './PinCard';

interface Props {
  map: MapLibre;
  list: Trouble[];
  selected: Trouble | undefined;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  onSelect: (id: number) => void;
  onClose: () => void;
}

/** What is on the roads now. Every player sees the same. */
export function TroubleSigns({ map, list, selected, speed, now, onSelect, onClose }: Props) {
  return (
    <>
      {list.map((t) => {
        const text = `${troubleName(t.kind)}${t.near ? ` near ${t.near}` : ''}`;
        return (
          <Pin key={t.id} map={map} at={[t.lon, t.lat]} layer={2}>
            <button type="button" className="trouble-pin" data-choice={`trouble-${t.id}`} aria-label={text} title={text} aria-pressed={t.id === selected?.id} onClick={() => onSelect(t.id)}><TroubleSign /></button>
          </Pin>
        );
      })}
      {selected && (
        <PinCard map={map} {...selected} title={troubleName(selected.kind)} onClose={onClose}>
          {selected.near && <p>On the road near {selected.near}</p>}
          <dl className="load">
            <dt>Until</dt><dd>{clock(selected.endsAt)}, in {duration(selected.endsAt - now)}</dd>
            <dt>Each vehicle waits</dt><dd>{duration((selected.delayMinutes * 60_000) / speed)}</dd>
          </dl>
          <p className="hint">That is {duration(selected.delayMinutes * 60_000)} in the game.</p>
        </PinCard>
      )}
    </>
  );
}

/** A warning sign as on a real road. */
export const TroubleSign = () => (
  <svg className="trouble-sign" viewBox="0 0 32 29" aria-hidden="true">
    <path className="plate" d="M16 3.5 29 26H3z" />
    <path className="mark" d="M16 11v7M16 22v.01" />
  </svg>
);
