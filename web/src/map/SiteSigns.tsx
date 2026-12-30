import type { Map as MapLibre } from 'maplibre-gl';
import { useMemo } from 'react';
import type { Site } from '../api';
import { minutesOf, wayOf } from '../yards/sites';
import '../yards/sites.css';
import { siteSides, useView } from './near';
import { Pin } from './Pin';

interface Props {
  map: MapLibre;
  sites: Site[];
  chosen?: string;
  onSelect: (id: string) => void;
}

/** The free places for a yard in a city. */
export function SiteSigns({ map, sites, chosen, onSelect }: Props) {
  const { zoom, view } = useView(map);
  const sides = useMemo(() => siteSides(sites, chosen, zoom, view), [sites, chosen, zoom, view]);
  return sites.map((s) => (
    <Pin key={s.id} map={map} at={[s.lon, s.lat]} layer={s.id === chosen ? 6 : 5}>
      <button type="button" className={`site-pin is-${sides.get(s.id) ?? 'nameless'}`} aria-pressed={s.id === chosen} aria-label={`${s.name}, ${wayOf(s)}`} onClick={() => onSelect(s.id)}>
        <i />
        <span className="name">{s.name} <small>{minutesOf(s)}</small></span>
      </button>
    </Pin>
  ));
}
