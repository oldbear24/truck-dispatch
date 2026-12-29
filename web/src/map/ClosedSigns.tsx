import type { Map as MapLibre } from 'maplibre-gl';
import type { Closure } from '../api';
import { clock, duration } from '../format';
import { aboutReason, closedText, reasonName } from '../fuel/closed';
import { upper } from '../fuel/words';
import { Icon } from '../Icon';
import { stopText } from '../road/stops';
import { useView } from './near';
import { Pin } from './Pin';
import { PinCard } from './PinCard';

/** Further out, there are too many other signs, and nobody plans a break there. */
const from = 6.5;

interface Props {
  map: MapLibre;
  list: Closure[];
  selected: Closure | undefined;
  now: number;
  onSelect: (id: number) => void;
  onClose: () => void;
}

/** Stops where drivers cannot take a break or fill up now. Every player sees the same. */
export function ClosedSigns({ map, list, selected, now, onSelect, onClose }: Props) {
  const { zoom } = useView(map);
  return (
    <>
      {list.filter((c) => zoom >= from || c === selected).map((c) => {
        const text = `${reasonName(c.reason)}: ${stopText(c.stop)} ${c.onlyFuel ? 'has no fuel' : 'is closed'}`;
        return (
          <Pin key={c.id} map={map} at={[c.stop.lon, c.stop.lat]} layer={0}>
            <button type="button" className="closed-pin" data-choice={`closed-${c.id}`} aria-label={text} title={text} aria-pressed={c === selected} onClick={() => onSelect(c.id)}><Icon name={c.onlyFuel ? 'noFuel' : 'closed'} /></button>
          </Pin>
        );
      })}
      {selected && (
        <PinCard map={map} id={selected.id} lon={selected.stop.lon} lat={selected.stop.lat} title={reasonName(selected.reason)} onClose={onClose}>
          <p>{upper(stopText(selected.stop))}{selected.stop.name && selected.stop.near && `, near ${selected.stop.near}`}</p>
          <dl className="load"><dt>{selected.onlyFuel ? 'No fuel until' : 'Closed until'}</dt><dd>{clock(selected.endsAt)}, in {duration(selected.endsAt - now)}</dd></dl>
          <p className="hint">{aboutReason(selected.reason)} {closedText(selected.onlyFuel)}</p>
        </PinCard>
      )}
    </>
  );
}
