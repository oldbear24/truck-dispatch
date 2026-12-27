import { layers } from '@protomaps/basemaps';
import {
  type FilterSpecification, type GeoJSONSource, LngLatBounds, Map as MapLibre, Marker, Popup, type StyleSpecification, addProtocol, setWorkerUrl,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Protocol } from 'pmtiles';
import { type ReactNode, type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../desk/Icon';
import { isCalm } from '../desk/motion';
import { kilometres, plural } from '../game/format';
import { drivenAt, splitRoute } from '../game/progress';
import type { City, RoutePoint, Truck } from '../game/types';
import { roadBetween } from '../game/world';
import { TruckSign } from '../TruckSign';
import { night } from './nightMap';

setWorkerUrl(workerUrl);
addProtocol('pmtiles', new Protocol().tile);

const assets = 'https://protomaps.github.io/basemaps-assets';
const tiles = '/tiles/region.pmtiles';
const credit =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> ' +
  '<a href="https://protomaps.com" target="_blank" rel="noreferrer">Protomaps</a>';

type LngLat = [number, number];
/** A part of the map in pixels from its top left corner. */
export interface View { left: number; top: number; right: number; bottom: number }
/** What a truck says about the load that is being dragged. */
export interface Note { text: string; canTake: boolean }

export interface Camera {
  /** Shows all cities. */
  home: () => void;
  /** The same, unless the player has moved the map. */
  settle: () => void;
  showRoad: (from: string, to: string) => void;
  /** The same, but only if a part of the road is out of sight. */
  revealRoad: (from: string, to: string) => void;
  goTo: (at: LngLat) => void;
}

interface Props {
  ref: Ref<Camera>;
  cities: City[];
  trucks: Truck[];
  companyId: number;
  /** Number of offers, only for cities whose freight the player can see. */
  offers: ReadonlyMap<string, number>;
  /** The road of an offer that the player looks at. */
  lit: { from: string; to: string } | null;
  selected: number | null;
  isFollowing: boolean;
  onFollowEnd: () => void;
  /** Set while a load is dragged. */
  notes: ReadonlyMap<number, Note> | null;
  over: number | null;
  /** The part that no window covers. */
  free: View;
  now: () => number;
  onSelectTruck: (id: number) => void;
  onSelectCity: (id: string) => void;
  /** Shown next to the selected truck. */
  card: ReactNode;
}

const nothing = { type: 'FeatureCollection', features: [] as never[] } as const;
const lines = (list: LngLat[][]) => ({
  type: 'FeatureCollection' as const,
  features: list.map((coordinates) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } })),
});
const firstPart = (points: RoutePoint[], share: number) => splitRoute(points, points.at(-1)![2] * share).behind;

export function MapView(props: Props) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [map, setMap] = useState<MapLibre | null>(null);
  const [hasTiles, setHasTiles] = useState(true);
  /** So far out that all names would not fit. */
  const [isFar, setIsFar] = useState(false);
  const pins = useRef(new Map<number, Marker>());
  const { cities, trucks, companyId, offers, lit, selected, notes, over, onSelectCity, onSelectTruck } = props;

  useEffect(() => {
    let isGone = false;
    let m: MapLibre | undefined;
    fetch(tiles, { method: 'HEAD' }).then((r) => r.ok, () => false).then((ok) => {
      if (isGone) return;
      setHasTiles(ok);
      m = new MapLibre({
        container: box.current!, bounds: boundsOf(cities.map((c) => [c.lon, c.lat])), fitBoundsOptions: { padding: around(box.current!, latest.current.free) },
        minZoom: 3.5, maxZoom: 14, dragRotate: false, style: styleFor(ok, cities), attributionControl: { compact: true },
      });
      m.touchZoomRotate.disableRotation();
      m.keyboard.disableRotation();
      m.on('dragstart', () => latest.current.onFollowEnd());
      // Not "load", which waits for every tile.
      m.once('style.load', () => {
        addRoads(m!);
        const look = () => setIsFar(m!.getZoom() < 4.7);
        m!.on('zoom', look);
        look();
        setMap(m!);
      });
    });
    return () => {
      isGone = true;
      setMap(null);
      m?.remove();
    };
  }, [cities]);

  const camera = useMemo((): Camera | null => {
    if (!map) return null;
    const free = () => latest.current.free;
    const fit = (points: LngLat[], maxZoom: number) =>
      map.fitBounds(boundsOf(points), { padding: around(box.current!, free()), maxZoom, animate: !isCalm(), duration: 700, linear: true });
    const road = (from: string, to: string) => roadBetween(from, to).points.map(([lon, lat]): LngLat => [lon, lat]);
    let isTouched = false;
    map.on('movestart', (e) => { isTouched ||= Boolean(e.originalEvent); });
    const home = () => {
      isTouched = false;
      fit(cities.map((c) => [c.lon, c.lat]), 9);
    };
    return {
      home,
      settle: () => { if (!isTouched) home(); },
      showRoad: (from, to) => fit(road(from, to), 8),
      revealRoad: (from, to) => {
        const { left, top, right, bottom } = free();
        const isSeen = road(from, to).every((p) => {
          const { x, y } = map.project(p);
          return x > left + 12 && x < right - 24 && y > top + 12 && y < bottom - 12;
        });
        if (!isSeen) fit(road(from, to), 8);
      },
      goTo: (center) => {
        const { x, y } = middle(free());
        const { clientWidth, clientHeight } = box.current!;
        map.easeTo({ center, zoom: Math.max(map.getZoom(), 7), offset: [x - clientWidth / 2, y - clientHeight / 2], duration: 600, animate: !isCalm() });
      },
    };
  }, [map, cities]);
  useImperativeHandle(props.ref, () => camera ?? { home() {}, settle() {}, showRoad() {}, revealRoad() {}, goTo() {} }, [camera]);

  const card = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    if (!map || selected === null) return;
    const popup = new Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, maxWidth: 'none', offset: 20, className: 'truck-popup' });
    popup.setDOMContent(card);
    let frame = requestAnimationFrame(function stay() {
      frame = requestAnimationFrame(stay);
      const pin = pins.current.get(selected);
      if (!pin) return;
      popup.setLngLat(map.unproject(map.project(pin.getLngLat()).add(pin.getOffset())));
      if (popup.isOpen()) return;
      popup.addTo(map);
      card.querySelector<HTMLElement>('.truck-card')?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      popup.remove();
    };
  }, [map, card, selected]);

  // Moves the trucks and draws their roads. Only stage times are known, never positions.
  useEffect(() => {
    if (!map) return;
    let frame = 0;
    let roadsAt = 0;
    let litRoad = '';
    let litAt = 0;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      const { trucks, companyId, lit, selected, isFollowing, now, free } = latest.current;
      const t = now();
      const parked = new Map<string, number>();
      const own: LngLat[][] = [];
      let chosen: { behind: LngLat[]; ahead: LngLat[] } | null = null;
      for (const truck of trucks) {
        const pin = pins.current.get(truck.id);
        if (!pin) continue;
        if (!truck.trip) {
          const n = parked.get(truck.cityId!) ?? 0; // side by side above the same city
          parked.set(truck.cityId!, n + 1);
          const city = cities.find((c) => c.id === truck.cityId)!;
          place(pin, [city.lon, city.lat], n * 30, -26);
          continue;
        }
        const parts = splitRoute(roadBetween(truck.trip.from, truck.trip.to).points, drivenAt(truck.trip.segments, t));
        place(pin, parts.position, 0, 0);
        if (truck.id === selected) chosen = parts;
        else if (truck.companyId === companyId) own.push(parts.ahead);
      }

      if (isFollowing && selected !== null && !map.isZooming()) {
        const pin = pins.current.get(selected);
        if (pin) {
          const at = map.project(pin.getLngLat());
          const goal = middle(free);
          const step = isCalm() ? 1 : 0.12; // catches up softly
          const { clientWidth, clientHeight } = box.current!;
          map.setCenter(map.unproject([clientWidth / 2 + (at.x - goal.x) * step, clientHeight / 2 + (at.y - goal.y) * step]));
        }
      }

      const key = lit ? `${lit.from}-${lit.to}` : '';
      if (key !== litRoad) {
        litRoad = key;
        litAt = time;
        if (!lit) source(map, 'lit').setData(nothing);
      }
      // The line runs from the start to the destination, to show the direction.
      const share = isCalm() ? 1 : Math.min(1, (time - litAt) / 320);
      if (lit && time - litAt < 500) source(map, 'lit').setData(lines([firstPart(roadBetween(lit.from, lit.to).points, share)]));
      if (time - roadsAt < 100) return;
      roadsAt = time;
      source(map, 'own').setData(lines(own));
      source(map, 'behind').setData(chosen ? lines([chosen.behind]) : nothing);
      source(map, 'ahead').setData(chosen ? lines([chosen.ahead]) : nothing);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [map, cities]);

  return (
    <div className={`map-area${lit ? ' has-lit-road' : ''}${isFar ? ' is-far' : ''}`}>
      <div ref={box} className="map" role="region" aria-label="Map of trucks and cities" />
      {map && cities.map((c) => {
        const count = offers.get(c.id);
        const isGoal = lit?.to === c.id;
        return (
          <Pin key={c.id} map={map} at={[c.lon, c.lat]} layer={isGoal ? 3 : 1}>
            <button type="button" className={`city${count === undefined ? ' is-unseen' : ''}${isGoal ? ' is-goal' : lit?.from === c.id ? ' is-start' : ''}`}
              aria-label={`${c.name}, ${count === undefined ? 'freight not visible' : plural(count, 'offer')}`} onClick={() => onSelectCity(c.id)}>
              <span className="name">{c.name}</span>
              {isGoal ? <b>{kilometres(roadBetween(lit.from, lit.to).meters)}</b> : count !== undefined && <b>{count}</b>}
            </button>
          </Pin>
        );
      })}
      {map && trucks.map((t) => {
        const isMine = t.companyId === companyId;
        const note = isMine ? notes?.get(t.id) : undefined;
        return (
          <Pin key={t.id} map={map} at={[0, 0]} layer={isMine ? (note ? 5 : 4) : 2} onReady={(m) => { if (m) pins.current.set(t.id, m); else pins.current.delete(t.id); }}>
            <button type="button" data-truck={isMine ? t.id : undefined} aria-label={isMine ? `Truck ${t.number}` : `${t.companyName}, truck ${t.number}`} aria-pressed={t.id === selected}
              className={`truck-pin${note ? (note.canTake ? ' can-take' : ' cannot-take') : ''}${over === t.id ? ' is-over' : ''}`} onClick={() => onSelectTruck(t.id)}>
              <TruckSign number={t.number} isForeign={!isMine} />
              {note && <span className="truck-note">{note.text}</span>}
            </button>
          </Pin>
        );
      })}
      {map && createPortal(props.card, card)}
      {map && (
        <div className="map-tools" role="group" aria-label="Map">
          <button type="button" className="tool" aria-label="Zoom in" onClick={() => map.zoomIn({ animate: !isCalm() })}><Icon name="in" /></button>
          <button type="button" className="tool" aria-label="Zoom out" onClick={() => map.zoomOut({ animate: !isCalm() })}><Icon name="out" /></button>
          <button type="button" className="tool" aria-label="Show all cities" title="Show all cities" onClick={() => { latest.current.onFollowEnd(); camera?.home(); }}><Icon name="home" /></button>
        </div>
      )}
      {!hasTiles && <p className="map-missing">The background map was not found. See README.md.</p>}
    </div>
  );
}

/** Puts React content at a place on the map. */
function Pin({ map, at, layer, onReady, children }: { map: MapLibre; at: LngLat; layer: number; onReady?: (m: Marker | null) => void; children: ReactNode }) {
  const [el] = useState(() => document.createElement('div'));
  const start = useRef({ at, onReady });
  useEffect(() => {
    const marker = new Marker({ element: el }).setLngLat(start.current.at).addTo(map);
    start.current.onReady?.(marker);
    return () => {
      start.current.onReady?.(null);
      marker.remove();
    };
  }, [map, el]);
  useEffect(() => { el.style.zIndex = String(layer); }, [el, layer]);
  return createPortal(children, el);
}

function place(pin: Marker, at: LngLat, x: number, y: number): void {
  const old = pin.getOffset();
  if (old.x !== x || old.y !== y) pin.setOffset([x, y]);
  pin.setLngLat(at);
}

const source = (map: MapLibre, id: string) => map.getSource<GeoJSONSource>(id)!;
const boundsOf = (points: LngLat[]) => points.reduce((b, p) => b.extend(p), new LngLatBounds());
const middle = (v: View) => ({ x: (v.left + v.right) / 2, y: (v.top + v.bottom) / 2 });

/** Keeps cities and their names inside the free part of the map. */
function around(box: HTMLElement, free: View) {
  const narrow = free.right - free.left < 500;
  return {
    left: free.left + (narrow ? 24 : 48), right: box.clientWidth - free.right + (narrow ? 84 : 120),
    top: free.top + 88, bottom: box.clientHeight - free.bottom + (narrow ? 36 : 76),
  };
}

function styleFor(hasTiles: boolean, cities: City[]): StyleSpecification {
  if (!hasTiles) return { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#16202a' } }] };
  // The game's cities have their own signs, so the map does not name them again.
  const others = ['!in', 'name', ...cities.map((c) => c.name), 'Praha', 'Hannover'];
  const [background, ...details] = layers('base', night, { lang: 'en' }).map((l) =>
    (l.id === 'places_locality' && 'filter' in l ? { ...l, filter: ['all', l.filter, others] as unknown as FilterSpecification } : l));
  // Details end where the map file ends. Beyond, its coarse tiles still show land and main roads.
  const far = layers('far', night).filter((l) => l.type === 'fill' || l.type === 'line').map((l) => ({ ...l, id: `far_${l.id}` }));
  return {
    version: 8,
    glyphs: `${assets}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${assets}/sprites/v4/dark`,
    sources: {
      far: { type: 'vector', tiles: [`pmtiles://${location.origin}${tiles}/{z}/{x}/{y}`], maxzoom: 4 },
      base: { type: 'vector', url: `pmtiles://${location.origin}${tiles}`, attribution: credit },
    },
    layers: [background!, ...far, ...details],
  };
}

function addRoads(map: MapLibre): void {
  const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  for (const id of ['own', 'behind', 'ahead', 'lit']) map.addSource(id, { type: 'geojson', data: nothing });
  map.addLayer({ id: 'own', type: 'line', source: 'own', layout, paint: { 'line-color': color('--route'), 'line-width': 2.5, 'line-opacity': 0.55 } });
  map.addLayer({ id: 'behind', type: 'line', source: 'behind', layout, paint: { 'line-color': color('--worn'), 'line-width': 4 } });
  map.addLayer({ id: 'ahead', type: 'line', source: 'ahead', layout, paint: { 'line-color': color('--route'), 'line-width': 5 } });
  map.addLayer({ id: 'lit-edge', type: 'line', source: 'lit', layout, paint: { 'line-color': '#0d141b', 'line-width': 11 } });
  map.addLayer({ id: 'lit', type: 'line', source: 'lit', layout, paint: { 'line-color': '#fff', 'line-width': 5 } });
}
