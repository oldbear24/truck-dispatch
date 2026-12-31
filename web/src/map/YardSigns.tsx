import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useReducer } from 'react';
import type { City, YardOnMap } from '../api';
import { sizeNames } from '../yards/words';
import { YardSign } from '../yards/YardSign';
import '../yards/sites.css';
import { landOf, onYardsPlaced } from './land';
import { useNear, useView } from './near';
import { Pin } from './Pin';

interface Props {
  map: MapLibre;
  cities: City[];
  list: YardOnMap[];
  companyId: number;
  /** The yard that the player wants to see here. */
  chosen?: number;
  /** While the player looks for a place, they only show what is taken. */
  onSelect: ((yard: YardOnMap) => void) | null;
}

/** From here on, a yard stands at its place. Further out it hangs below the sign of its city, or it would lie on top of it. */
const placeFrom = 9;
/** From here on, there is room for the name of a company. */
const nameFrom = 11;

/** The own yards, and from near by those of all others. */
export function YardSigns({ map, cities, list, companyId, chosen, onSelect }: Props) {
  const { zoom } = useView(map);
  const [, placed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onYardsPlaced(map, placed), [map]);
  const land = landOf(map);
  const near = useNear(map, cities);
  const isPlaced = zoom >= placeFrom;
  return list.filter((y) => y.companyId === companyId || y.id === chosen || near?.cities.some((c) => c.id === y.city)).map((y) => {
    const isOwn = y.companyId === companyId;
    const city = cities.find((c) => c.id === y.city);
    const isChosen = y.id === chosen;
    const text = `${isOwn ? 'Your yard' : `The yard of ${y.name}`} in ${city?.name ?? 'an unknown place'}, ${y.site.name}. ${sizeNames[y.size]}${y.isBuilding ? '. Something is built there' : ''}`;
    const sign = <><YardSign size={y.size} colours={y.colours} isBuilding={y.isBuilding} />{(isChosen || (!isOwn && zoom >= nameFrom)) && <span className="name">{isOwn ? y.site.name : y.name}</span>}</>;
    const look = `yard-pin${isOwn ? ' is-own' : ''}${isPlaced ? '' : ' is-below'}${isChosen ? ' is-chosen' : ''}`;
    return (
      <Pin key={y.id} map={map} at={isPlaced || !city ? (land?.isSeen && land.yardAt(y.id)) || [y.site.lon, y.site.lat] : [city.lon, city.lat]} layer={isChosen ? 4 : isOwn ? 2 : 1}>
        {onSelect ? <button type="button" className={look} data-choice={`yard-${y.id}`} aria-label={text} title={text} onClick={() => onSelect(y)}>{sign}</button>
          : <span className={look} role="img" aria-label={text} title={text}>{sign}</span>}
      </Pin>
    );
  });
}
