import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useMemo } from 'react';
import type { Site } from '../api';
import { minutesOf, wayOf } from '../yards/sites';
import '../yards/sites.css';
import { siteRooms, siteSides, useView } from './near';
import { Pin } from './Pin';
import { keepFree } from './style';

interface Props {
  map: MapLibre;
  sites: Site[];
  chosen?: string;
  /** So many pixels are covered at the left. */
  left: number;
  onSelect: (id: string) => void;
}

/** The free places for a yard in a city. */
export function SiteSigns({ map, sites, chosen, left, onSelect }: Props) {
  const { zoom, view } = useView(map);
  const sides = useMemo(() => {
    const west = Math.max(view.west, map.unproject([left, 0]).lng);
    return siteSides(sites, chosen, zoom, { ...view, west });
  }, [map, sites, chosen, zoom, view, left]);
  useEffect(() => keepFree(map, siteRooms(sites, sides), 'sites'), [map, sites, sides]);
  useEffect(() => () => { if (map.style) keepFree(map, [], 'sites'); }, [map]);
  return sites.map((s) => (
    <Pin key={s.id} map={map} at={[s.lon, s.lat]} layer={s.id === chosen ? 6 : 5}>
      <button type="button" className={`site-pin is-${sides.get(s.id) ?? 'nameless'}`} aria-pressed={s.id === chosen} aria-label={`${s.name}, ${wayOf(s)}`} onClick={() => onSelect(s.id)}>
        <i />
        <span className="name">{s.name} <small>{minutesOf(s)}</small></span>
      </button>
    </Pin>
  ));
}
