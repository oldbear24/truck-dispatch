import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useState } from 'react';
import type { City, Place, Site } from '../api';
import { isCalm } from '../motion';
import { type Label, flat, labelsThatFit } from '../drawing';
import { type Level, levelAt } from './rows';
import type { LngLat, Room } from './style';

/** From this zoom on, the map shows the places of a city. Further out they would lie on top of each other. */
const nearFrom = 9;

export const isNear = (map: MapLibre) => map.getZoom() >= nearFrom;

/** Changes only when the map comes near or goes far away, and not with each step between. */
export function useLevel(map: MapLibre): Level {
  const [level, setLevel] = useState(() => levelAt(map.getZoom()));
  useEffect(() => {
    const look = () => setLevel(levelAt(map.getZoom()));
    look();
    map.on('zoom', look);
    return () => { map.off('zoom', look); };
  }, [map]);
  return level;
}

/** Goes so near to a city or to a stop that everybody there has a sign of their own. */
export function lookInto(map: MapLibre, center: LngLat): void {
  map.easeTo({ center, zoom: 9.4, duration: 700, animate: !isCalm() });
}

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

/** What the player sees from west to east, in degrees. */
export interface Span { west: number; east: number }

/** Something on the map with a name beside it. */
interface Named {
  id: string;
  lon: number;
  lat: number;
  /** Of the name, in pixels. */
  width: number;
  /** The name is always there, and the others have to give way. It is this high. */
  fixed?: { height: number };
}

/**
 * On which side of its sign each name stands. Names that would cover something
 * are missing, until the player comes nearer. The first ones in the list matter
 * most. A sign has this size. With a view, no name is cut off at its left or
 * right edge.
 */
function sidesAt(list: Named[], zoom: number, size: number, view?: Span): Map<string, Side> {
  const scale = (512 * 2 ** zoom) / (2 * Math.PI);
  const points = list.map((p) => flat([p.lon, p.lat]));
  const free = 1000; // around everything, because the map does not end where the signs do
  const [left, top] = [Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y))];
  const spots = list.map((n, i) => ({ ...n, x: (points[i]!.x - left) * scale + free, y: (points[i]!.y - top) * scale + free }));
  const apart = size / 2 + 4;
  const [west, east] = view ? [view.west, view.east].map((lon) => (flat([lon, 0]).x - left) * scale + free) as [number, number] : [-Infinity, Infinity];
  const isCut = (l: Label) => l.x < west || l.x + l.width > east;
  const dots = spots.map(({ id, x, y }): Label => ({ text: id, x: x - size / 2, y, width: size, height: size }));
  const sides = new Map<string, Side>();
  // The large ones go where they hide less.
  const large = spots.flatMap(({ id, x, y, width, fixed }): Label[] => {
    if (!fixed) return [];
    const [right, back] = [x - size / 2, x + size / 2 - (size + width)].map((from): Label => ({ text: id, x: from, y, width: size + width, height: fixed.height })) as [Label, Label];
    const hidden = (l: Label) => (isCut(l) ? 100 : 0) + dots.filter((d) => d.text !== id && d.x < l.x + l.width && l.x < d.x + size && Math.abs(d.y - y) < (fixed.height + size) / 2).length;
    const isBack = hidden(back) < hidden(right);
    sides.set(id, isBack ? 'left' : 'right');
    return [isBack ? back : right];
  });
  const names = spots.filter((s) => !s.fixed).flatMap(({ id, x, y, width }): Label[] => [{ text: id, x: x + apart, y, width }, { text: id, x: x - apart - width, y, width }]).filter((l) => !isCut(l));
  const shown = labelsThatFit(names, { signs: [...large, ...dots], road: [] }, { width: Infinity, height: Infinity });
  for (const l of shown) sides.set(l.text, l.x > spots.find((s) => s.id === l.text)!.x ? 'right' : 'left');
  return sides;
}

/** The names of the places in a city. */
export const sidesOf = (places: Place[], loads: ReadonlyMap<string, number>, zoom: number) =>
  sidesAt(places.map(({ id, name, lon, lat }) => ({ id, lon, lat, width: name.length * perLetter + (loads.has(id) ? perNumber : 0) })), zoom, 2 * (beside - 4));

/** The names of free places for a yard, with the way to the motorway behind them. That of the chosen one is always there. */
export const siteSides = (sites: Site[], chosen: string | undefined, zoom: number, view?: Span) =>
  sidesAt(sites.toSorted((a, b) => Number(b.id === chosen) - Number(a.id === chosen)).map(({ id, name, lon, lat }) => ({ id, lon, lat, width: name.length * perLetter + 46, ...(id === chosen && { fixed: { height: 28 } }) })), zoom, 24, view);

/** What the signs of those places cover. */
export const siteRooms = (sites: Site[], sides: ReadonlyMap<string, Side>): Room[] =>
  sites.map((s) => ({ at: [s.lon, s.lat], side: sides.get(s.id) ?? 'right', width: 16 + (sides.has(s.id) ? s.name.length * perLetter + 50 : 0), height: 20 }));

/** What decides about the name of a city: one with a mark comes first, and the goal of a road has a large sign. */
export interface CityName extends Pick<City, 'id' | 'name' | 'lon' | 'lat'> { isGoal: boolean; isStart: boolean; isMarked: boolean; hasNumber: boolean; /** The home of the player, or a vehicle is there. */ isOwn?: boolean }

const matters = (c: CityName) => (c.isGoal ? 3 : c.isStart ? 2 : c.isMarked || c.isOwn ? 1 : 0);

/** Pixels: how wide the name of a city is, with what stands behind it. */
const widthOf = ({ name, isGoal, hasNumber }: CityName) => (isGoal ? name.length * 10 + 28 + (hasNumber ? 70 : 0) : name.length * 7.5 + (hasNumber ? perNumber : 0));

/** The names of cities. That of a goal is always there, because it is what the player looks for, and so are those of the own city and where the own vehicles are. */
export function citySides(cities: CityName[], zoom: number, view?: Span): Map<string, Side> {
  const sides = sidesAt(cities.toSorted((a, b) => matters(b) - matters(a)).map((c) => ({
    id: c.id, lon: c.lon, lat: c.lat, width: widthOf(c), ...(c.isGoal && { fixed: { height: 36 } }),
  })), zoom, 14, view);
  for (const c of cities) if ((c.hasNumber || c.isOwn) && !c.isGoal && !sides.has(c.id)) sides.set(c.id, 'right');
  return sides;
}

/** What the sign of a city covers with its name, where the background may not write anything. */
export function roomsOf(cities: CityName[], sides: ReadonlyMap<string, Side>): Room[] {
  return cities.map((c) => ({
    at: [c.lon, c.lat], side: sides.get(c.id) ?? 'right', width: 2 * (beside - 9) + (sides.has(c.id) ? 4 + widthOf(c) : 0), height: c.isGoal ? 36 : 20,
  }));
}

/** The zoom and the edges of the map in small steps, so that names do not jump all the time while it moves. */
export function useView(map: MapLibre): { zoom: number; view: Span } {
  const [now, setNow] = useState(() => viewOf(map));
  useEffect(() => {
    const look = () => setNow((old) => {
      const next = viewOf(map);
      return next.zoom === old.zoom && next.view.west === old.view.west && next.view.east === old.view.east ? old : next;
    });
    map.on('move', look);
    look();
    return () => { map.off('move', look); };
  }, [map]);
  return now;
}

function viewOf(map: MapLibre): { zoom: number; view: Span } {
  const bounds = map.getBounds();
  const zoom = Math.floor(map.getZoom() * 4) / 4;
  const step = 8 / 2 ** zoom; // about 11 pixels
  return { zoom, view: { west: Math.ceil(bounds.getWest() / step) * step, east: Math.floor(bounds.getEast() / step) * step } };
}
