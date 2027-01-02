import { layers } from '@protomaps/basemaps';
import type { BackgroundLayerSpecification, ExpressionSpecification, FilterSpecification, GeoJSONSource, Map as MapLibre, StyleSpecification } from 'maplibre-gl';
import type { City } from '../api';
import { landOf } from './land';
import { night } from './nightMap';

export type LngLat = [number, number];

const assets = 'https://protomaps.github.io/basemaps-assets';
/** The file of the map in the background. */
export const tiles = `${location.origin}/tiles/region.pmtiles`;
const credit =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> ' +
  '<a href="https://protomaps.com" target="_blank" rel="noreferrer">Protomaps</a>';

/** The map in the background, or plain land as long as the server has no map yet. */
export function styleFor(hasTiles: boolean, cities: City[]): StyleSpecification {
  if (!hasTiles) return { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': night.earth } }] };
  // The game's cities have their own signs, so the map does not name them again.
  // Many have another name in their own country, such as Wien, and Cottbus has one in two languages.
  const names = [...cities.map((c) => c.name), 'Cottbus - Chóśebuz'];
  const others = [['!in', 'name', ...names], ['!in', 'name:en', ...names]];
  const [background, ...details] = layers('base', night, { lang: 'en' }).map((l) => {
    if (l.id === 'places_locality' && 'filter' in l) return { ...l, filter: ['all', l.filter, ...others] as unknown as FilterSpecification };
    // The name of a country moves a little when a city of the game is in its place.
    if (l.id === 'places_country' && l.type === 'symbol') return { ...l, layout: { ...l.layout, 'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'], 'text-radial-offset': 1.5 } } as typeof l;
    return l;
  });
  // Details end where the map file ends. Beyond, its coarse tiles still show land and main roads.
  const far = layers('far', night).filter((l) => l.type === 'fill' || l.type === 'line').map((l) => ({ ...l, id: `far_${l.id}` }));
  return {
    version: 8,
    glyphs: `${assets}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${assets}/sprites/v4/dark`,
    sources: {
      far: { type: 'vector', tiles: [`pmtiles://${tiles}/{z}/{x}/{y}`], maxzoom: 4 },
      base: { type: 'vector', url: `pmtiles://${tiles}`, attribution: credit },
    },
    // Further east there are no tiles at all. There is land, so it must not look like the sea.
    layers: [{ ...background!, paint: { 'background-color': night.earth } } as BackgroundLayerSpecification, ...far, ...details],
  };
}

const nothing = { type: 'FeatureCollection', features: [] as never[] } as const;

/** The kinds of road that the game draws: all that were driven, and those of the own trucks, of the chosen truck, and of an offer. */
/** Trains, planes and boats of others: small, and never in the way of the own ones. */
export function drawOthers(map: MapLibre, points: LngLat[]): void {
  map.getSource<GeoJSONSource>('others')?.setData({ type: 'FeatureCollection', features: points.map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates } })) });
}

type Drawn = 'driven' | 'own' | 'behind' | 'ahead' | 'lit' | 'rail' | 'car' | 'deep' | 'just' | 'shallow' | 'ferry';

/** A part of the map that a sign covers, in pixels. It begins a little beside its point and goes to one side. */
export interface Room { at: LngLat; side: 'right' | 'left'; width: number; height: number }

/** Each kind of sign keeps its own rooms. */
const roomsOf = ['cities', 'sites'] as const;

/** Empty pictures that keep the names of the background away. */
export function keepFree(map: MapLibre, rooms: Room[], of: (typeof roomsOf)[number] = 'cities'): void {
  const source = map.getSource<GeoJSONSource>(`rooms-${of}`);
  if (!source) return;
  const features = rooms.map(({ at, side, width, height }) => {
    const wide = Math.ceil(width / 8) * 8; // so that there are not too many of them
    const picture = `room-${wide}-${height}`;
    if (!map.hasImage(picture)) map.addImage(picture, { width: wide, height, data: new Uint8Array(wide * height * 4) });
    return { type: 'Feature' as const, properties: { picture, side: side === 'right' ? 'left' : 'right' }, geometry: { type: 'Point' as const, coordinates: at } };
  });
  source.setData({ type: 'FeatureCollection', features });
}

export function addRoads(map: MapLibre): void {
  const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  for (const id of ['driven', 'own', 'behind', 'ahead', 'lit', 'rail', 'car', 'deep', 'just', 'shallow', 'ferry']) map.addSource(id, { type: 'geojson', data: nothing });
  // Over the land with its names, and under everything of today. Far out, the line is thin.
  const visibility = 'none';
  const wide = (by: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 4, 1.1 * by, 7, 2 * by, 10, 3.5 * by, 14, 6 * by];
  map.addLayer({ id: 'dusk', type: 'background', layout: { visibility }, paint: { 'background-color': '#0a1017', 'background-opacity': 0.5 } });
  map.addLayer({ id: 'driven-glow', type: 'line', source: 'driven', layout: { ...layout, visibility }, paint: { 'line-color': color('--amber'), 'line-width': wide(3.5), 'line-blur': wide(2.5), 'line-opacity': 0.4 } });
  map.addLayer({ id: 'driven', type: 'line', source: 'driven', layout: { ...layout, visibility }, paint: { 'line-color': color('--amber-lit'), 'line-width': wide(1) } });
  map.addSource('others', { type: 'geojson', data: nothing });
  // Dark and light pieces, as one knows railways from other maps
  map.addLayer({ id: 'rail-line', type: 'line', source: 'rail', layout, paint: { 'line-color': '#0c1218', 'line-width': 5 } });
  map.addLayer({ id: 'rail-pieces', type: 'line', source: 'rail', layout: { 'line-join': 'round' }, paint: { 'line-color': '#e8e2d4', 'line-width': 2.6, 'line-dasharray': [3, 3] } });
  map.addLayer({ id: 'others', type: 'circle', source: 'others', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 2.5, 10, 4.5, 14, 6], 'circle-color': '#aebac5', 'circle-stroke-color': '#0c1218', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'own', type: 'line', source: 'own', layout, paint: { 'line-color': color('--route'), 'line-width': 2.5, 'line-opacity': 0.55 } });
  map.addLayer({ id: 'behind', type: 'line', source: 'behind', layout, paint: { 'line-color': color('--worn'), 'line-width': 4 } });
  map.addLayer({ id: 'ahead', type: 'line', source: 'ahead', layout, paint: { 'line-color': color('--route'), 'line-width': 5 } });
  // The river for a boat. What is too shallow is also broken into pieces, for those who do not see the colours well.
  map.addLayer({ id: 'ferry', type: 'line', source: 'ferry', layout: { 'line-join': 'round' }, paint: { 'line-color': '#9fd3e4', 'line-width': 2, 'line-opacity': 0.75, 'line-dasharray': [3, 2.5] } });
  map.addLayer({ id: 'deep', type: 'line', source: 'deep', layout, paint: { 'line-color': '#4da3ff', 'line-width': 6 } });
  map.addLayer({ id: 'just', type: 'line', source: 'just', layout, paint: { 'line-color': '#ffc53d', 'line-width': 6 } });
  map.addLayer({ id: 'shallow', type: 'line', source: 'shallow', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ff6b52', 'line-width': 7, 'line-dasharray': [1.5, 0.8] } });
  map.addLayer({ id: 'car', type: 'line', source: 'car', layout, paint: { 'line-color': color('--amber'), 'line-width': 5 } });
  map.addLayer({ id: 'lit-edge', type: 'line', source: 'lit', layout, paint: { 'line-color': '#0d141b', 'line-width': 11 } });
  map.addLayer({ id: 'lit', type: 'line', source: 'lit', layout, paint: { 'line-color': '#fff', 'line-width': 5 } });
  // The last layer gets its place first, and the names of the background only what is left.
  for (const of of roomsOf) {
    map.addSource(`rooms-${of}`, { type: 'geojson', data: nothing });
    map.addLayer({
      id: `rooms-${of}`, type: 'symbol', source: `rooms-${of}`,
      layout: { 'icon-image': ['get', 'picture'], 'icon-anchor': ['get', 'side'], 'icon-offset': ['match', ['get', 'side'], 'left', ['literal', [-8, 0]], ['literal', [8, 0]]], 'icon-allow-overlap': true, 'icon-padding': 0 },
    });
  }
}

/** Switches the driven roads on or off, with the dusk around them. */
export function showDriven(map: MapLibre, isOn: boolean): void {
  for (const id of ['dusk', 'driven-glow', 'driven']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', isOn ? 'visible' : 'none');
}

/** What is drawn now, for a land that comes later. */
const drawn = new WeakMap<MapLibre, Map<string, LngLat[][]>>();
export const drawnOn = (map: MapLibre): ReadonlyMap<string, LngLat[][]> => drawn.get(map) ?? new Map();

export function drawRoads(map: MapLibre, kind: Drawn, lines: LngLat[][]): void {
  if (!drawn.has(map)) drawn.set(map, new Map());
  drawn.get(map)!.set(kind, lines);
  landOf(map)?.drawRoads(kind, lines);
  map.getSource<GeoJSONSource>(kind)?.setData({
    type: 'FeatureCollection',
    features: lines.map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } })),
  });
}
