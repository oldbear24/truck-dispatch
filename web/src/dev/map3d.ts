import 'maplibre-gl/dist/maplibre-gl.css';
import { addProtocol, Map as MapLibre, Marker, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Protocol } from 'pmtiles';
import { styleFor } from '../map/style';
import { begins, type Hour, Map3d, pitchAt } from '../map3d/Map3d';

// A sample of the big map in 3D. It is a page of its own and not a part of the game yet.

setWorkerUrl(workerUrl);
addProtocol('pmtiles', new Protocol().tile);

const cities: Record<string, [lon: number, lat: number, zoom: number, bearing: number]> = {
  'Hradec Králové': [15.8135, 50.2137, 15.7, 40], Prague: [14.4295, 50.0835, 15.6, -20], Salzburg: [13.0445, 47.8035, 15.4, 200], 'Zell am See': [12.7985, 47.3225, 14.9, 262], Bratislava: [17.1085, 48.1435, 15.5, 10],
};
const query = new URLSearchParams(location.search);
const [lon, lat] = cities['Hradec Králové']!;
let isTilted = true;
/** While the camera follows the own truck. */
let ride: { zoom: number; bearing: number; since: number } | null = null;
const map = new MapLibre({
  container: 'map', center: [lon, lat], zoom: 11, bearing: 0, minZoom: 5, maxZoom: 19, maxPitch: 75, pitchWithRotate: false, touchPitch: false, style: styleFor(true, []), attributionControl: { compact: true, customAttribution: 'Heights: Copernicus' },
  // The nearer one is, the more the map tilts.
  transformCameraUpdate: ({ zoom }) => ({ pitch: isTilted ? pitchAt(zoom) + (ride ? 11 * Math.max(0, Math.min(1, zoom - 16.4)) : 0) : 0 }),
});
const land = new Map3d(map, { map: `${location.origin}/tiles/region.pmtiles`, heights: `${location.origin}/heights` }, [lon, lat]);
land.rest = Number(query.get('rest')) || 0;
Object.assign(window, { sample: { map, land } });

const go = (name: string, isQuick = false) => {
  const [x, y, zoom, turn] = cities[name]!;
  if (isQuick) map.jumpTo({ center: [x, y], zoom, bearing: turn });
  else map.flyTo({ center: [x, y], zoom, bearing: turn, duration: 5200, curve: 1.5, essential: true });
};
const add = (to: string, label: string, act: () => void) => {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = act;
  document.getElementById(to)!.append(button);
  return button;
};
for (const name of Object.keys(cities)) add('cities', name, () => { if (ride) setRide(false); go(name); });
const hours = (['day', 'evening', 'night'] as Hour[]).map((hour) => {
  const button = add('hours', hour[0]!.toUpperCase() + hour.slice(1), () => { land.setHour(hour); for (const b of hours) b.setAttribute('aria-pressed', String(b === button)); });
  button.setAttribute('aria-pressed', String(hour === 'day'));
  return button;
});
const toggle = document.getElementById('toggle')!;
toggle.onclick = () => {
  isTilted = land.isOn = !land.isOn;
  toggle.setAttribute('aria-pressed', String(land.isOn));
  map.easeTo({ pitch: isTilted ? pitchAt(map.getZoom()) : 0, zoom: map.getZoom() + 0.0001, duration: 500 });
};

// The camera drives behind the own truck. The wheel changes how near it is.
const follow = document.getElementById('follow')!;
const setRide = (isOn: boolean) => {
  ride = isOn ? { zoom: Math.max(17.6, map.getZoom()), bearing: map.getBearing(), since: performance.now() } : null;
  follow.setAttribute('aria-pressed', String(isOn));
  for (const by of [map.scrollZoom, map.dragPan, map.touchZoomRotate, map.dragRotate]) by[isOn ? 'disable' : 'enable']();
};
follow.onclick = () => { if (land.isOn && map.getZoom() < 14.5) map.jumpTo({ zoom: 15.5 }); setRide(!ride); };
map.getContainer().addEventListener('wheel', (e) => { if (ride) ride.zoom = Math.max(14.5, Math.min(19, ride.zoom - e.deltaY * 0.0016)); }, { passive: true });
let from: { center: [number, number]; zoom: number } | null = null;
const drive = () => {
  requestAnimationFrame(drive);
  const truck = ride && land.truck();
  if (!ride || !truck) { from = null; return; }
  const { lng, lat } = map.getCenter();
  from ??= { center: [lng, lat], zoom: map.getZoom() };
  const turn = ((truck.bearing - ride.bearing + 540) % 360) - 180;
  ride.bearing += turn * 0.03;
  // It glides there first, and then stays with the truck.
  const t = Math.min(1, (performance.now() - ride.since) / 1800);
  const soft = t * t * (3 - 2 * t);
  const zoom = map.getZoom() + (ride.zoom - map.getZoom()) * (t < 1 ? 0.06 : 0.12);
  map.jumpTo({ center: [from.center[0] + (truck.at[0] - from.center[0]) * soft, from.center[1] + (truck.at[1] - from.center[1]) * soft], zoom, bearing: ride.bearing });
};
requestAnimationFrame(drive);

const names: { sign: HTMLElement; isPart: boolean; at: [number, number]; long: number; people: number }[] = [];
land.onPlaces = (places) => {
  for (const { place, at } of places) {
    const sign = document.createElement('div');
    sign.className = `name${place.isPart ? ' is-part' : ''}${place.people > 50_000 ? ' is-large' : ''}`;
    sign.textContent = place.name;
    new Marker({ element: sign, anchor: 'bottom' }).setLngLat(at).addTo(map);
    names.push({ sign, isPart: place.isPart, at, long: sign.offsetWidth, people: place.people });
  }
  names.sort((a, b) => Number(a.isPart) - Number(b.isPart) || b.people - a.people);
  showNames();
};
/** The more important name wins where two would lie on each other. */
const showNames = () => {
  const taken: [x: number, y: number, wide: number][] = [];
  for (const { sign, isPart, at, long } of names) {
    const { x, y } = map.project(at);
    const isFree = !taken.some(([a, b, wide]) => Math.abs(a - x) < (wide + long) / 2 + 8 && Math.abs(b - y) < 24);
    const isShown = land.isOn && map.getZoom() > begins + (isPart ? 0.9 : 0.3) && isFree;
    sign.style.visibility = isShown ? '' : 'hidden';
    if (isShown) taken.push([x, y, long]);
  }
};
map.on('move', showNames);

const hint = document.getElementById('hint')!;
map.on('zoom', () => { hint.style.opacity = map.getZoom() > 14.5 ? '0' : '1'; });
const { card } = land;
let [pictures, since] = [0, performance.now()];
const count = () => { pictures++; requestAnimationFrame(count); };
requestAnimationFrame(count);
land.onNumbers = (n) => {
  const now = performance.now();
  if (now - since < 700) return;
  document.getElementById('numbers')!.textContent = `${Math.round((pictures * 1000) / (now - since))} pictures a second · ${n.perPicture.toFixed(1)} ms · ${n.blocks} blocks${n.waiting ? `, ${n.waiting} coming` : ''} · ${(n.triangles / 1e6).toFixed(2)} million triangles · ${card}`;
  Object.assign(window, { numbers: n });
  [pictures, since] = [0, now];
};
if (query.get('at')) go(query.get('at')!, true);
