import { layers } from '@protomaps/basemaps';
import type { BackgroundLayerSpecification, FilterSpecification, GeoJSONSource, Map as MapLibre, StyleSpecification } from 'maplibre-gl';
import type { City } from '../api';
import { night } from './nightMap';

export type LngLat = [number, number];

const assets = 'https://protomaps.github.io/basemaps-assets';
const tiles = `${location.origin}/tiles/region.pmtiles`;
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
  const [background, ...details] = layers('base', night, { lang: 'en' }).map((l) =>
    (l.id === 'places_locality' && 'filter' in l ? { ...l, filter: ['all', l.filter, ...others] as unknown as FilterSpecification } : l));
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

/** The kinds of road that the game draws: of the own trucks, of the chosen truck, and of an offer. */
type Drawn = 'own' | 'behind' | 'ahead' | 'lit';

export function addRoads(map: MapLibre): void {
  const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  for (const id of ['own', 'behind', 'ahead', 'lit']) map.addSource(id, { type: 'geojson', data: nothing });
  map.addLayer({ id: 'own', type: 'line', source: 'own', layout, paint: { 'line-color': color('--route'), 'line-width': 2.5, 'line-opacity': 0.55 } });
  map.addLayer({ id: 'behind', type: 'line', source: 'behind', layout, paint: { 'line-color': color('--worn'), 'line-width': 4 } });
  map.addLayer({ id: 'ahead', type: 'line', source: 'ahead', layout, paint: { 'line-color': color('--route'), 'line-width': 5 } });
  map.addLayer({ id: 'lit-edge', type: 'line', source: 'lit', layout, paint: { 'line-color': '#0d141b', 'line-width': 11 } });
  map.addLayer({ id: 'lit', type: 'line', source: 'lit', layout, paint: { 'line-color': '#fff', 'line-width': 5 } });
}

export function drawRoads(map: MapLibre, kind: Drawn, lines: LngLat[][]): void {
  map.getSource<GeoJSONSource>(kind)?.setData({
    type: 'FeatureCollection',
    features: lines.map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } })),
  });
}
