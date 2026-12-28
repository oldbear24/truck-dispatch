import type { Map as MapLibre } from 'maplibre-gl';
import { useMemo } from 'react';
import type { City } from '../api';
import { kilometres } from '../format';
import { Icon } from '../Icon';
import { type Near, citySides, headingOf, useView } from './near';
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
  /** Cities whose river has no water for ships. */
  dry?: ReadonlySet<string>;
  /** What the grey ones say to screen readers. */
  unmarked: string;
  lit: Lit | null;
  /** The city that the player has chosen. */
  chosen?: string;
  /** From near by, the name of a city stands above its places. */
  near?: Near | null;
  onSelect: (id: string) => void;
}

export function CitySigns({ map, cities, marks, dry, unmarked, lit, chosen, near, onSelect }: Props) {
  const { zoom, view } = useView(map);
  const [goal, start] = [lit ? lit.to : chosen, lit?.from];
  const sides = useMemo(() => citySides(cities.map((c) => ({
    ...c, isGoal: c.id === goal, isStart: c.id === start, isMarked: marks.has(c.id), hasNumber: c.id === goal ? lit?.meters !== undefined : marks.get(c.id)?.offers !== undefined,
  })), zoom, view), [cities, marks, goal, start, lit?.meters, zoom, view]);
  return cities.map((c) => {
    const mark = marks.get(c.id);
    const isGoal = goal === c.id;
    const isHeading = near?.cities.includes(c) ?? false;
    const kind = isGoal ? ' is-goal' : start === c.id ? ' is-start' : '';
    const side = isHeading ? '' : ` is-${sides.get(c.id) ?? 'nameless'}`;
    return (
      <Pin key={c.id} map={map} at={isHeading ? headingOf(c) : [c.lon, c.lat]} layer={isGoal || mark ? 3 : 1}>
        <button type="button" className={`city${mark ? '' : ' is-unseen'}${kind}${isHeading ? ' is-heading' : ''}${side}`} aria-label={`${c.name}, ${mark?.label ?? unmarked}${dry?.has(c.id) ? ', drought' : ''}`} data-choice={`city-${c.id}`} onClick={() => onSelect(c.id)}>
          <span className="name">{c.name}</span>
          {dry?.has(c.id) && <Icon name="drought" />}
          {lit && isGoal ? lit.meters !== undefined && <b>{kilometres(lit.meters)}</b> : mark?.offers !== undefined && <b>{mark.offers}</b>}
        </button>
      </Pin>
    );
  });
}
