import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { Truck } from '../api';
import { drawRoads, showDriven } from '../map/style';
import { decodeLine, useRoadMap } from './roadMap';

interface Props {
  map: MapLibre;
  fleet: Truck[];
  /** Gets all points of the roads once, for a player who came to see them. */
  onSee?: (points: [lon: number, lat: number][]) => void;
}

/** All roads that the company has driven shine on the map, and the land around them is darker. */
export function DrivenRoads({ map, fleet, onSee }: Props) {
  const { data } = useRoadMap(fleet);
  useEffect(() => {
    showDriven(map, true);
    return () => showDriven(map, false);
  }, [map]);
  useEffect(() => { if (data) drawRoads(map, 'driven', data.lines.map(decodeLine)); }, [map, data]);
  const isSeen = useRef(false);
  useEffect(() => {
    if (!onSee) isSeen.current = false;
    else if (data && data.lines.length > 0 && !isSeen.current) {
      isSeen.current = true;
      onSee(data.lines.flatMap(decodeLine));
    }
  }, [data, onSee]);
  return null;
}
