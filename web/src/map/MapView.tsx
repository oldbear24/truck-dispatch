import { LngLatBounds, Map as MapLibre, addProtocol, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { type ReactNode, type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { type City, type PlaceKind, type StopKind, isMapReady } from '../api';
import { Icon } from '../Icon';
import { isCalm } from '../motion';
import { isSpot, lookOf } from '../map3d/footprints';
import { allStops } from './stopList';
import { getLines } from '../lines/api';
import { berthsOf } from '../lines/berths';
import { type Air, type SpotOnLand, type LandOnMap, type YardOnLand, chooseLand, landOf, setLand, useRenewed, wantsLand } from './land';
import { isNear } from './near';
import { placesOfOpen } from './start';
import { patientTiles } from './patientTiles';
import { type LngLat, addRoads, drawnOn, styleFor, tiles } from './style';

setWorkerUrl(workerUrl);
addProtocol('pmtiles', patientTiles(tiles));

/** A part of the map in pixels from its top left corner. */
export interface View { left: number; top: number; right: number; bottom: number }

export interface Camera {
  /** Shows the part around the own company, unless the player has chosen another part of the map. */
  settle: () => void;
  /** Shows a road, or a single place, if a part of it is out of sight. A short road is also too small from far away. */
  reveal: (road: LngLat[], isShort?: boolean) => void;
  /** The shift is from the place to what stands there, in pixels. */
  goTo: (at: LngLat, shift?: [x: number, y: number], isShort?: boolean) => void;
  /** Goes so near that single streets can be seen. */
  goClose: (at: LngLat) => void;
  /** Shows many roads as large as possible. */
  showAll: (points: LngLat[]) => void;
  /** Whether the map shows the places of cities. */
  isNear: () => boolean;
}

interface Props {
  ref?: Ref<Camera>;
  cities: City[];
  /** What it shows at first. Without it, all cities where one can drive. */
  start?: LngLat[];
  /** The part that nothing covers. */
  free: View;
  className?: string;
  /** The player moves the map by hand. */
  onMoved?: () => void;
  /** The light, the season and the weather of the land in 3D. Without it, the map is always flat. */
  airAt?: (place: LngLat) => Air;
  /** The yards that stand on it. */
  yards?: readonly YardOnLand[];
  /** The own land at the lines. */
  lands?: readonly LandOnMap[];
  /** Somebody rides along on it, so it has to be there, whatever the player has chosen. */
  needsLand?: boolean;
  /** More buttons below the ones for the camera. */
  tools?: ReactNode;
  /** What stands on the map. */
  children: (map: MapLibre) => ReactNode;
}

/** The map. Until the server has prepared its background, everything of the game is shown on plain land. */
export function MapView(props: Props) {
  const hasTiles = useMapReady();
  return hasTiles === undefined ? <div className="map-area" /> : <Surface key={String(hasTiles)} hasTiles={hasTiles} {...props} />;
}

function Surface({ hasTiles, ref, cities, start, free, className = '', onMoved, airAt, yards = noYards, lands = noLands, needsLand = false, tools, children }: Props & { hasTiles: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef({ free, onMoved, start });
  latest.current = { free, onMoved, start };
  const [map, setMap] = useState<MapLibre | null>(null);
  /** So far out that all names would not fit. */
  const [isFar, setIsFar] = useState(false);

  useEffect(() => {
    const m = new MapLibre({
      container: box.current!, bounds: boundsOf(latest.current.start ?? placesOfOpen(cities)), fitBoundsOptions: { padding: around(box.current!, latest.current.free) },
      minZoom: 3.5, maxZoom: 16, dragRotate: false, style: styleFor(hasTiles, cities), attributionControl: { compact: true },
    });
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.on('dragstart', () => latest.current.onMoved?.());
    // Not "load", which waits for every tile.
    m.once('style.load', () => {
      addRoads(m);
      const look = () => setIsFar(m.getZoom() < 4.7);
      m.on('zoom', look);
      look();
      setMap(m);
    });
    return () => {
      setMap(null);
      landOf(m)?.dispose();
      setLand(m, null);
      m.remove();
    };
  }, [cities, hasTiles]);

  const [hasLand, showLand] = useLand(hasTiles ? map : null, cities, airAt, yards, lands, needsLand);
  const camera = useMemo(() => map && cameraOf(map, cities, () => latest.current.free, () => latest.current.start), [map, cities]);
  useImperativeHandle(ref, () => camera ?? { settle() {}, reveal() {}, goTo() {}, goClose() {}, showAll() {}, isNear: () => false }, [camera]);

  return (
    <div className={`map-area ${className}${isFar ? ' is-far' : ''}`}>
      <div ref={box} className="map" role="region" aria-label="Map of trucks and cities" />
      {map && children(map)}
      {map && camera && (
        <div className="map-tools" role="group" aria-label="Map">
          <button type="button" className="tool" aria-label="Zoom in" onClick={() => map.zoomIn({ animate: !isCalm() })}><Icon name="in" /></button>
          <button type="button" className="tool" aria-label="Zoom out" onClick={() => map.zoomOut({ animate: !isCalm() })}><Icon name="out" /></button>
          <button type="button" className="tool" aria-label="Show all cities" title="Show all cities" onClick={() => { onMoved?.(); camera.home(); }}><Icon name="all" /></button>
          {airAt && hasTiles && <button type="button" className="tool map-switch is-text" aria-label="Land in 3D" aria-pressed={hasLand} title={`Land in 3D when you zoom in: ${hasLand ? 'on' : 'off'}`} onClick={() => showLand(!hasLand)}>3D</button>}
          {tools}
        </div>
      )}
      {!hasTiles && <p className="map-pending" role="status">The server is still preparing the map. It appears here as soon as it is ready.</p>}
    </div>
  );
}

/** The land in 3D under the map, if the player wants it. Without it, not even its code is loaded. */
function useLand(map: MapLibre | null, cities: City[], airAt: Props['airAt'], yards: readonly YardOnLand[], lands: readonly LandOnMap[], needsLand: boolean): [hasLand: boolean, show: (isOn: boolean) => void] {
  const [isWanted, setHasLand] = useState(wantsLand);
  const hasLand = isWanted || needsLand;
  const latest = useRef(airAt);
  latest.current = airAt;
  const own = useRef(yards);
  own.current = yards;
  const atLines = useRef(lands);
  atLines.current = lands;
  /** The land leaves room for each yard, so it is made again when there is a new one or when one has moved. */
  const places = [...yards.map(({ id, at, size }) => `${id} ${at.join()} ${size}`), ...lands.map(({ id, size }) => `${id} ${size}`)].join();
  const isThere = map !== null && hasLand && airAt !== undefined;
  const renewed = useRenewed(map);
  /** The trees and the fields are made for one season. */
  const season = isThere ? airAt(centreOf(map)).outside.season : undefined;
  useEffect(() => {
    if (!isThere) return;
    let isGone = false;
    let timer = 0;
    import('../map3d/attach').then(({ attach }) => {
      if (isGone) return;
      const land = attach(map, new Set(cities.map((c) => c.name)), season, own.current, spotsOf(cities), atLines.current);
      setLand(map, land);
      const shine = () => { if (latest.current) land.shine(latest.current(centreOf(map))); };
      shine();
      timer = window.setInterval(shine, 1000);
      for (const [kind, lines] of drawnOn(map)) land.drawRoads(kind, lines);
    }).catch((e) => console.warn('The land in 3D is missing, so the map stays flat.', e));
    return () => {
      isGone = true;
      clearInterval(timer);
      landOf(map)?.dispose();
      setLand(map, null);
    };
  }, [isThere, map, cities, season, places, renewed]);
  useEffect(() => { if (map) landOf(map)?.yards(yards); }, [map, yards]);
  useEffect(() => { if (map) landOf(map)?.lands(lands); }, [map, lands]);
  return [hasLand, (isOn) => { chooseLand(isOn); setHasLand(isOn); }];
}

/** What gets a model on the land: places to load, and stops. Without the stops, the places are still there. */
async function spotsOf(cities: readonly City[]): Promise<SpotOnLand[]> {
  const lines = (await getLines().catch(() => null))?.lines ?? [];
  const all: { id: string; kind: PlaceKind | StopKind; lon: number; lat: number }[] = [...cities.flatMap((c) => c.places), ...(await allStops().catch(() => [])).map((s) => ({ ...s, kind: lookOf(s) }))];
  return [...all.flatMap(({ id, kind, lon, lat }): SpotOnLand[] => (isSpot(kind) ? [{ id, kind, at: [lon, lat] }] : [])), ...berthsOf(lines, (place) => { const own = all.find((p) => p.id === place); return own && [own.lon, own.lat]; })];
}
const noYards: readonly YardOnLand[] = [];
const noLands: readonly LandOnMap[] = [];
const centreOf = (map: MapLibre): LngLat => { const { lng, lat } = map.getCenter(); return [lng, lat]; };

function cameraOf(map: MapLibre, cities: City[], free: () => View, start: () => LngLat[] | undefined): Camera & { home: () => void } {
  const box = map.getContainer();
  let isTouched = false;
  map.on('movestart', (e) => { isTouched ||= Boolean(e.originalEvent); });
  const fit = (points: LngLat[], maxZoom: number, padding = around(box, free())) =>
    map.fitBounds(boundsOf(points), { padding, maxZoom, animate: !isCalm(), duration: 700, linear: true });
  const home = () => {
    isTouched = false;
    fit(placesOfOpen(cities), 9);
  };
  const show = (road: LngLat[], maxZoom: number) => {
    const { left, right } = free();
    const padding = around(box, free());
    // The large sign of the destination hangs to the right of its city.
    if (road.length > 1 && road.at(-1)![0] > road[0]![0]) padding.right = box.clientWidth - right + Math.min(200, (right - left) * 0.42);
    fit(road, maxZoom, padding);
  };
  const moveTo = (center: LngLat, zoom: number, [right, down] = [0, 0]) => {
    const { x, y } = middle(free());
    map.easeTo({ center, zoom, offset: [x - box.clientWidth / 2 - right, y - box.clientHeight / 2 - down], duration: 600, animate: !isCalm() });
  };
  return {
    home,
    settle: () => { if (!isTouched) fit(start() ?? placesOfOpen(cities), 9); },
    reveal: (road, isShort = false) => {
      const { left, top, right, bottom } = free();
      const isSeen = road.every((p) => {
        const { x, y } = map.project(p);
        return x > left + 12 && x < right - 24 && y > top + 12 && y < bottom - 12;
      });
      if (isSeen && !(isShort && !isNear(map))) return;
      if (road.length > 1) show(road, isShort ? 11 : 8);
      else moveTo(road[0]!, map.getZoom());
    },
    goTo: (at, shift, isShort = false) => {
      isTouched = true;
      moveTo(at, Math.max(map.getZoom(), isShort ? 9.5 : 7), shift);
    },
    goClose: (at) => {
      isTouched = true;
      moveTo(at, Math.max(map.getZoom(), 13));
    },
    showAll: (points) => {
      isTouched = true;
      fit(points, 10);
    },
    isNear: () => isNear(map),
  };
}

/** Undefined until the first answer, then checks again until the map exists. */
export function useMapReady(): boolean | undefined {
  const [isReady, setIsReady] = useState<boolean>();
  useEffect(() => {
    let timer: number | undefined;
    let isGone = false;
    const check = async () => {
      const ok = await isMapReady();
      if (isGone) return;
      setIsReady(ok);
      if (!ok) timer = window.setTimeout(check, 10_000);
    };
    check();
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
  }, []);
  return isReady;
}

const boundsOf = (points: LngLat[]) => points.reduce((b, p) => b.extend(p), new LngLatBounds());
export const middle = (v: View) => ({ x: (v.left + v.right) / 2, y: (v.top + v.bottom) / 2 });

/** Keeps cities and their names inside the free part of the map. */
function around(box: HTMLElement, free: View) {
  const isNarrow = free.right - free.left < 500;
  // Except on a phone, the tools stand at the right edge too.
  const names = box.clientWidth < 500 ? 84 : 120;
  return {
    left: free.left + (isNarrow ? 24 : 48), right: box.clientWidth - free.right + names,
    top: free.top + 88, bottom: box.clientHeight - free.bottom + (isNarrow ? 36 : 76),
  };
}
