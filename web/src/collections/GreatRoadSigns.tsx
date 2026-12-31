import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect } from 'react';
import type { GreatRoad, Truck } from '../api';
import { useView } from '../map/near';
import { Pin } from '../map/Pin';
import './collections.css';
import { isOnlyForVans, useGreatRoads } from './greatRoads';
import { RoadBadge } from './RoadBadge';

/** From here on, there is room for the names. */
const nameFrom = 7.5;
/** On the whole map, small ones do not hide each other. */
const smallBelow = 5.8;

/** All great roads on the map. They are only there for those who come from the board. */
export function GreatRoadSigns({ map, roads, fleet, onSee }: { map: MapLibre; roads: readonly GreatRoad[]; fleet: Truck[]; /** Shows all these places once. */ onSee?: (points: [number, number][]) => void }) {
  const { zoom } = useView(map);
  const { data } = useGreatRoads(fleet);
  useEffect(() => onSee?.(roads.map(({ lon, lat }) => [lon, lat])), []);
  return (
    <>
      {roads.map((road) => {
        const isOwn = data?.some((w) => w.id === road.id) === true;
        const text = `${road.name}, ${road.fact}${isOwn ? ', you have the badge' : isOnlyForVans(road.id) ? ', only for vans' : ''}`;
        return (
          <Pin key={road.id} map={map} at={[road.lon, road.lat]} layer={5}>
            <span className={`road-pin${zoom < smallBelow ? ' is-far' : ''}`} title={text}><RoadBadge road={road} isOwn={isOwn} label={text} />{zoom >= nameFrom && <b aria-hidden="true">{road.name}</b>}</span>
          </Pin>
        );
      })}
    </>
  );
}
