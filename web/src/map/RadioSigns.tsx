import type { Map as MapLibre } from 'maplibre-gl';
import type { Heard } from '../api';
import { duration } from '../format';
import { Icon } from '../Icon';
import { troubleName } from '../road/causes';
import { heardAgo, whoWarned } from '../road/radio';
import { Pin } from './Pin';
import { PinCard } from './PinCard';

interface Props {
  map: MapLibre;
  list: Heard[];
  selected: Heard | undefined;
  now: number;
  onSelect: (id: number) => void;
  onClose: () => void;
}

/** What drivers have warned of on the radio. Only those who have heard it see it, and nobody knows whether it is still there. */
export function RadioSigns({ map, list, selected, now, onSelect, onClose }: Props) {
  return (
    <>
      {list.map((h) => {
        const text = `${troubleName(h.kind)}${h.near ? ` near ${h.near}` : ''}, ${heardAgo(h.heardAt, now)}`;
        return (
          <Pin key={h.id} map={map} at={[h.lon, h.lat]} layer={2}>
            <button type="button" className="radio-pin" data-choice={`radio-${h.id}`} aria-label={text} title={text} aria-pressed={h.id === selected?.id} onClick={() => onSelect(h.id)}>
              <span className="radio-sign"><Icon name={h.kind === 'weight_check' ? 'scale' : 'radio'} /></span>
              <span className="radio-ago">{duration(now - h.heardAt)} ago</span>
            </button>
          </Pin>
        );
      })}
      {selected && (
        <PinCard map={map} {...selected} title={troubleName(selected.kind)} onClose={onClose}>
          <p>{selected.near && `Near ${selected.near}, `}<b>{heardAgo(selected.heardAt, now)}</b></p>
          <p className="hint">{whoWarned(selected)} It may be gone by now. Only a truck that is too heavy has to fear it.</p>
        </PinCard>
      )}
    </>
  );
}
