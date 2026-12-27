import { layers } from '@protomaps/basemaps';
import { type GeoJSONSource, LngLatBounds, Map as MapLibre, Marker, NavigationControl, Popup, addProtocol, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Protocol } from 'pmtiles';
import { useEffect, useRef, useState } from 'react';
import type { City, RoutePoint, Truck } from './api';
import { night } from './nightMap';
import { drivenAt, splitRoute } from './progress';

setWorkerUrl(workerUrl);
addProtocol('pmtiles', new Protocol().tile);

const assets = 'https://protomaps.github.io/basemaps-assets';
const credit =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> ' +
  '<a href="https://protomaps.com" target="_blank" rel="noreferrer">Protomaps</a>';

const line = (coordinates: [number, number][]) =>
  ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }) as const;
/** Space around a route, so that the floating panel does not cover it. */
const clear = () => (matchMedia('(max-width: 45rem)').matches ? { top: 40, right: 60, bottom: 60, left: 40 } : { top: 70, right: 80, bottom: 70, left: 470 });

const nothing = { type: 'FeatureCollection', features: [] as never[] } as const;

export interface MapViewProps {
  cities: City[];
  trucks: Truck[];
  routes: ReadonlyMap<number, RoutePoint[]>;
  /** Trucks of other companies are shown in grey. */
  companyId: number | null;
  selected: number | null;
  /** Route to show for the selected truck: its trip, or the one being planned. */
  shownRoute: number | null;
  now: () => number;
  onSelectTruck: (id: number) => void;
  onSelectCity: (id: string) => void;
}

export function MapView(props: MapViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [map, setMap] = useState<MapLibre | null>(null);

  useEffect(() => {
    const bounds = new LngLatBounds();
    for (const c of latest.current.cities) bounds.extend([c.lon, c.lat]);
    const m = new MapLibre({
      container: box.current!,
      bounds,
      fitBoundsOptions: { padding: clear() },
      maxZoom: 16,
      dragRotate: false,
      style: {
        version: 8,
        glyphs: `${assets}/fonts/{fontstack}/{range}.pbf`,
        sprite: `${assets}/sprites/v4/dark`,
        sources: { base: { type: 'vector', url: `pmtiles://${location.origin}/tiles/region.pmtiles`, attribution: credit } },
        layers: layers('base', night, { lang: 'en' }),
      },
    });
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    m.touchZoomRotate.disableRotation();
    m.on('load', () => {
      const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      m.addSource('ahead', { type: 'geojson', data: nothing });
      m.addSource('behind', { type: 'geojson', data: nothing });
      m.addSource('cities', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: latest.current.cities.map((c) => ({
            type: 'Feature', properties: { id: c.id }, geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
          })),
        },
      });
      const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
      m.addLayer({ id: 'ahead-edge', type: 'line', source: 'ahead', layout, paint: { 'line-color': '#0d141b', 'line-width': 9 } });
      m.addLayer({ id: 'behind', type: 'line', source: 'behind', layout, paint: { 'line-color': color('--worn'), 'line-width': 4 } });
      m.addLayer({ id: 'ahead', type: 'line', source: 'ahead', layout, paint: { 'line-color': color('--route'), 'line-width': 5 } });
      m.addLayer({
        id: 'cities', type: 'circle', source: 'cities',
        paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': color('--sign'), 'circle-stroke-width': 3.5 },
      });
      m.on('click', 'cities', (e) => {
        const id = e.features?.[0]?.properties.id;
        if (id) latest.current.onSelectCity(id);
      });
      m.on('mouseenter', 'cities', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'cities', () => { m.getCanvas().style.cursor = ''; });
      setMap(m);
    });
    return () => {
      setMap(null);
      m.remove();
    };
  }, []);

  // Moves the trucks. The server sends only stage times, never positions.
  useEffect(() => {
    if (!map) return;
    const markers = new Map<number, Marker>();
    let frame = 0;
    let lastLine = 0;
    let lineFor: string | null = null;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      const { trucks, routes, cities, companyId, selected, shownRoute, now } = latest.current;
      const t = now();
      const parked = new Map<string, number>();
      for (const truck of trucks) {
        const route = truck.trip && routes.get(truck.trip.routeId);
        const place = truck.trip ? truck.trip.from : truck.cityId;
        const city = cities.find((c) => c.id === place);
        let at: [number, number] | undefined = city && [city.lon, city.lat];
        let offset = 0;
        if (truck.trip && route) at = splitRoute(route, drivenAt(truck.trip.segments, t)).position;
        else if (place) {
          offset = parked.get(place) ?? 0; // side by side in the same city
          parked.set(place, offset + 1);
        }
        if (!at) continue;
        let marker = markers.get(truck.id);
        if (!marker) {
          const mine = truck.companyId === companyId;
          marker = new Marker({ element: truckSign(truck, mine, () => latest.current.onSelectTruck(truck.id)) }).setLngLat(at).addTo(map);
          if (!mine) marker.setPopup(new Popup({ offset: 16, closeButton: false }).setText(`${truck.companyName}, truck ${truck.number}`));
          markers.set(truck.id, marker);
        }
        marker.setLngLat(at).setOffset([offset * 34, 0]);
        marker.getElement().classList.toggle('is-selected', truck.id === selected);
      }

      const shown = shownRoute === null ? undefined : routes.get(shownRoute);
      const trip = trucks.find((k) => k.id === selected)?.trip;
      const key = shown ? `${shownRoute}/${trip?.id}` : null;
      if (key === lineFor && (!trip || time - lastLine < 1000)) return;
      const isNewRoute = key !== lineFor;
      lastLine = time;
      lineFor = key;
      const parts = shown && splitRoute(shown, trip ? drivenAt(trip.segments, t) : 0);
      map.getSource<GeoJSONSource>('ahead')?.setData(parts ? line(parts.ahead) : nothing);
      map.getSource<GeoJSONSource>('behind')?.setData(parts && trip ? line(parts.behind) : nothing);
      if (shown && isNewRoute) {
        const bounds = new LngLatBounds();
        for (const [lon, lat] of shown) bounds.extend([lon, lat]);
        map.fitBounds(bounds, { padding: clear(), animate: !matchMedia('(prefers-reduced-motion: reduce)').matches });
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      for (const m of markers.values()) m.remove();
    };
  }, [map]);

  return <div ref={box} className="map" role="region" aria-label="Map of trucks and cities" />;
}

/** A priority-road sign with the truck's number. */
function truckSign(truck: Truck, mine: boolean, onSelect: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = mine ? 'truck-sign' : 'truck-sign is-foreign';
  button.setAttribute('aria-label', mine ? `Truck ${truck.number}` : `${truck.companyName}, truck ${truck.number}`);
  const number = document.createElement('span');
  number.textContent = String(truck.number);
  button.append(number);
  if (mine) {
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      onSelect();
    });
  }
  return button;
}
