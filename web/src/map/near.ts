import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useState } from 'react';
import type { City, Place } from '../api';
import { type Label, flat, labelsThatFit } from '../drawing';
import type { LngLat } from './style';

/** From this zoom on, the map shows the places of a city. Further out they would lie on top of each other. */
const nearFrom = 9;

export const isNear = (map: MapLibre) => map.getZoom() >= nearFrom;

/** What the player sees from near by. */
export interface Near {
  zoom: number;
  cities: City[];
}

/** The cities in sight and the zoom in small steps, or null while the map shows no places. */
export function useNear(map: MapLibre, cities: City[]): Near | null {
  const [near, setNear] = useState<Near | null>(null);
  useEffect(() => {
    let known = '';
    const look = () => {
      const zoom = Math.round(map.getZoom() * 5) / 5;
      const bounds = map.getBounds();
      const [west, south, east, north] = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
      const [x, y] = [(east - west) / 4, (north - south) / 4]; // a little more, for names that reach into the picture
      const seen = isNear(map) ? cities.filter((c) => c.places.some((p) => p.lon > west - x && p.lon < east + x && p.lat > south - y && p.lat < north + y)) : [];
      const now = seen.length ? `${zoom} ${seen.map((c) => c.id).join()}` : '';
      if (now === known) return;
      known = now;
      setNear(seen.length ? { zoom, cities: seen } : null);
    };
    map.on('move', look);
    look();
    return () => { map.off('move', look); };
  }, [map, cities]);
  return near;
}

/** Above all places of a city there is room for its name. */
export function headingOf({ lon, lat, places }: City): LngLat {
  if (!places.length) return [lon, lat];
  const lons = places.map((p) => p.lon);
  return [(Math.min(...lons) + Math.max(...lons)) / 2, Math.max(...places.map((p) => p.lat))];
}

export type Side = 'right' | 'left';

/** Pixels: half of a sign with the space to its name, and about as wide as a letter and a number are. */
const [beside, perLetter, perNumber] = [17, 7, 26];

/**
 * On which side of its sign the name of each place stands. Names that would cover
 * something are missing, until the player comes nearer. The first places in the
 * list matter most.
 */
export function sidesOf(places: Place[], loads: ReadonlyMap<string, number>, zoom: number): Map<string, Side> {
  const scale = (512 * 2 ** zoom) / (2 * Math.PI);
  const points = places.map((p) => flat([p.lon, p.lat]));
  const free = 1000; // around everything, because the map does not end where the places do
  const [left, top] = [Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y))];
  const spots = places.map(({ id, name }, i) => ({
    id, x: (points[i]!.x - left) * scale + free, y: (points[i]!.y - top) * scale + free, width: name.length * perLetter + (loads.has(id) ? perNumber : 0),
  }));
  const names = spots.flatMap(({ id, x, y, width }): Label[] => [{ text: id, x: x + beside, y, width }, { text: id, x: x - beside - width, y, width }]);
  const signs = spots.map(({ id, x, y }): Label => ({ text: id, x: x - 13, y, width: 26, height: 26 }));
  const shown = labelsThatFit(names, { signs, road: [] }, { width: Infinity, height: Infinity });
  return new Map(shown.map((l) => [l.text, l.x > spots.find((s) => s.id === l.text)!.x ? 'right' : 'left']));
}
