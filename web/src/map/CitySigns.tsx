import type { Map as MapLibre } from 'maplibre-gl';
import type { City } from '../api';
import { kilometres } from '../format';
import { Pin } from './Pin';

/** What a city shows next to its name. */
export interface CityMark {
  /** Number of offers. */
  offers?: number;
  /** For screen readers, after the name of the city. */
  label: string;
}

/** A road from one city to another that the player looks at. */
export interface Lit { from: string | null; to: string; meters?: number }

interface Props {
  map: MapLibre;
  cities: City[];
  /** Cities without a mark are shown in grey. */
  marks: ReadonlyMap<string, CityMark>;
  /** What the grey ones say to screen readers. */
  unmarked: string;
  lit: Lit | null;
  onSelect: (id: string) => void;
}

export function CitySigns({ map, cities, marks, unmarked, lit, onSelect }: Props) {
  return cities.map((c) => {
    const mark = marks.get(c.id);
    const isGoal = lit?.to === c.id;
    const kind = isGoal ? ' is-goal' : lit?.from === c.id ? ' is-start' : '';
    return (
      <Pin key={c.id} map={map} at={[c.lon, c.lat]} layer={isGoal || mark ? 3 : 1}>
        <button type="button" className={`city${mark ? '' : ' is-unseen'}${kind}`} aria-label={`${c.name}, ${mark?.label ?? unmarked}`} onClick={() => onSelect(c.id)}>
          <span className="name">{c.name}</span>
          {isGoal ? lit.meters !== undefined && <b>{kilometres(lit.meters)}</b> : mark?.offers !== undefined && <b>{mark.offers}</b>}
        </button>
      </Pin>
    );
  });
}
