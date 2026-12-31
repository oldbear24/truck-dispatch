import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect } from 'react';
import type { Truck } from '../api';
import { drawRoads, showDriven } from '../map/style';
import { decodeLine, useRoadMap } from './roadMap';

/** All roads that the company has driven shine on the map, and the land around them is darker. */
export function DrivenRoads({ map, fleet }: { map: MapLibre; fleet: Truck[] }) {
  const { data } = useRoadMap(fleet);
  useEffect(() => {
    showDriven(map, true);
    return () => showDriven(map, false);
  }, [map]);
  useEffect(() => { if (data) drawRoads(map, 'driven', data.lines.map(decodeLine)); }, [map, data]);
  return null;
}
