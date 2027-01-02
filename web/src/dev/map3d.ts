import 'maplibre-gl/dist/maplibre-gl.css';
import { addProtocol, Map as MapLibre, Marker, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Protocol } from 'pmtiles';
import { styleFor } from '../map/style';
import type { Season } from '../yard/outside';
import { begins, Map3d, pitchAt, whole } from '../map3d/Map3d';
import { plainLook } from '../garage/carriers/look';
import { berthId } from '../lines/berths';
import { loadGround, taxiOf } from '../lines/ground';
import { otherOnLand } from '../lines/traffic';
import { placeAt, wayOf } from '../lines/way';
import { firstSeat, type Seat } from '../map3d/seat';
import { sampleBerths, sampleSpots, sampleYards, sampleLands } from './yards3d';
import type { WeatherKind } from '../api';
import type { YardSize } from '../yard/plan';

// A sample of the big map in 3D. It is a page of its own and not a part of the game yet.

setWorkerUrl(workerUrl);
addProtocol('pmtiles', new Protocol().tile);

const cities: Record<string, [lon: number, lat: number, zoom: number, bearing: number]> = {
  'Hradec Králové': [15.8135, 50.2137, 15.7, 40], 'Großglockner': [12.7735, 47.0895, 13.3, 236], Prague: [14.4295, 50.0835, 15.6, -20], Salzburg: [13.0445, 47.8035, 15.4, 200], 'Zell am See': [12.7985, 47.3225, 14.9, 262], Bratislava: [17.1085, 48.1435, 15.5, 10], 'Brno race track': [16.4465, 49.2058, 15.5, 20],
};
const query = new URLSearchParams(location.search);
const [lon, lat] = cities['Hradec Králové']!;
const season = (query.get('season') ?? 'spring') as Season;
let isTilted = true;
/** While the camera follows the own truck. */
let ride: { zoom: number; bearing: number; since: number } | null = null;
/** How far the player has tilted the map by hand, in degrees more or less than by itself. */
let lean = 0;
/** How much more the chosen place is tilted by itself. */
let wished = 0;
/** What the map has asked for the last time, and what it has got. */
let [asked, given] = [0, 0];
const pitchFor = (zoom: number, pitch: number): number => {
  // The map counts on from one of both, and the difference is what the hand has done.
  const moved = Math.abs(pitch - given) < Math.abs(pitch - asked) ? pitch - given : pitch - asked;
  asked = pitch;
  // From far away, the map is as it always is, and begins again without what the hand has done.
  if (zoom < begins) lean = wished;
  const own = isTilted ? pitchAt(zoom) + (ride ? 11 * Math.max(0, Math.min(1, zoom - 16.4)) : 0) : 0;
  if (Math.abs(moved) < 20) lean = Math.max(-own, Math.min(72 - own, lean + moved));
  return given = isTilted ? Math.max(0, Math.min(72, own + lean)) : 0;
};
const map = new MapLibre({
  container: 'map', center: [lon, lat], zoom: 9.6, bearing: 0, minZoom: 5, maxZoom: 21.5, aroundCenter: false, maxPitch: 75, style: styleFor(true, []), attributionControl: { compact: true, customAttribution: 'Heights: Copernicus' },
  // The nearer one is, the more the map tilts.
  transformCameraUpdate: ({ zoom, pitch }) => ({ pitch: pitchFor(zoom, pitch) }),
});
const lands = await sampleLands(query.get('lands') as YardSize | null);
const land = new Map3d(map, { map: `${location.origin}/tiles/region.pmtiles`, heights: `${location.origin}/heights` }, (query.get('opened')?.split(',').map(Number) as [number, number] | undefined) ?? [lon, lat], season, sampleYards, sampleBerths().then((berths) => [...sampleSpots, ...berths]), lands);
land.rest = Number(query.get('rest')) || 0;
land.hasGuest = true;
Object.assign(window, { sample: { map, land } });

const go = (name: string, isQuick = false) => {
  const [x, y, zoom, turn] = cities[name]!;
  lean = wished = name === 'Großglockner' ? 10 : 0;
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
const air = { hour: 12, outside: { season, snow: season === 'winter' ? 0.9 : 0, fog: 0, rain: 0, snowfall: 0 } };
// ?weather=clouds&hour=17&next=rain for the sky around a seat
const kind = query.get('weather') as WeatherKind | null;
if (kind) { air.hour = Number(query.get('hour') ?? 14); Object.assign(air.outside, { kind, ...(query.get('next') && { next: query.get('next') }), ...(kind === 'rain' && { rain: 0.7 }), ...(kind === 'storm' && { rain: 0.9 }), ...(kind === 'snow' && { snowfall: 0.7, snow: 0.8 }) }); }
const shine = () => land.shine(air.hour, air.outside);
const pressed = (list: HTMLElement[], own: HTMLElement) => { for (const b of list) b.setAttribute('aria-pressed', String(b === own)); };
const hours = ([['Morning', 6.6], ['Day', 12], ['Evening', 19.4], ['Night', 23]] as const).map(([label, hour]) => {
  const button = add('hours', label, () => { air.hour = hour; shine(); pressed(hours, button); });
  button.setAttribute('aria-pressed', String(hour === 12));
  return button;
});
const fog = add('hours', 'Fog', () => { air.outside.fog = air.outside.fog ? 0 : 0.7; fog.setAttribute('aria-pressed', String(air.outside.fog > 0)); shine(); });
for (const [label, what] of [['Rain', 'rain'], ['Snowfall', 'snowfall']] as const) { const button = add('hours', label, () => { air.outside[what] = air.outside[what] ? 0 : 0.9; button.setAttribute('aria-pressed', String(air.outside[what] > 0)); shine(); }); }
// Other seasons have other trees and fields, so the land is made again.
for (const s of ['spring', 'summer', 'autumn', 'winter'] as const) add('seasons', s[0]!.toUpperCase() + s.slice(1), () => { const { lng, lat } = map.getCenter(); location.search = `?season=${s}&view=${[lng.toFixed(5), lat.toFixed(5), map.getZoom().toFixed(2), map.getBearing().toFixed(0)].join()}`; }).setAttribute('aria-pressed', String(s === season));
shine();
// The first own train, boat and plane. ?train=5000, ?boat=5000 or ?plane=5000 puts it 5 km from the start, and &still lets it stand there.
const colours = ['#c9402f', '#2f6fb0', '#e08a2c', '#3f8f5a', '#d9dde0'];
const own = { train: { file: () => import('./rail.json'), speed: 24, loads: 14 }, boat: { file: () => import('./river.json'), speed: 3.5, loads: 21 }, plane: { file: () => import('./air.json'), speed: 90, loads: 4 } } as const;
const line1 = { train: 'rail', boat: 'river', plane: 'air' } as const;
async function run(kind: keyof typeof own, from: number, isStill = false): Promise<void> {
  const { file, speed, loads } = own[kind];
  const { default: line } = await file();
  const way = wayOf(line.points as [number, number][], line.meters);
  const began = performance.now();
  // &times=4 is as quick as in the game.
  const times = Number(query.get('times') ?? 1);
  const head = (later: number) => (isStill ? from : Math.min(way.meters, from + (Math.max(0, performance.now() + later - began) / 1000) * speed * times));
  land.ownTrains = [{ id: 1, kind, way, head, isBack: false, look: { ...plainLook[kind], dirt: 0.1 }, loads: Array.from({ length: loads }, (_, k) => colours[k % colours.length]!), wagons: Array.from({ length: loads }, (_, k) => (['closed', 'open', 'container', 'cooled'] as const)[k % 4]!), berths: [berthId(line1[kind], false), berthId(line1[kind], true)] }];
  map.jumpTo({ center: placeAt(way, Math.max(from, kind === 'train' ? 240 : 0) - (kind === 'train' ? 120 : 0)), zoom: kind === 'plane' ? 16.4 : 17.2 });
}
for (const [kind, label] of [['train', 'Own train'], ['boat', 'Own boat'], ['plane', 'Own plane']] as const) {
  add('cities', label, () => void run(kind, kind === 'boat' ? 4000 : 0));
  // &seat=inside or &seat=outside rides along.
  if (query.has(kind)) void run(kind, Number(query.get(kind)), query.has('still')).then(() => { if (query.has('seat')) land.sit({ ...firstSeat(1, kind), place: query.get('seat') as Seat['place'] }); });
}
// &taxi=prague-1-out:900,prague-4-out:60 puts planes on their ways on the ground, and &roll lets them go on.
if (query.has('taxi')) void loadGround().then(() => {
  const began = performance.now();
  const go = () => {
    const gone = query.has('roll') ? ((performance.now() - began) / 1000) * 12 : 0;
    land.ownTrains = query.get('taxi')!.split(',').flatMap((text, i) => {
      const [id, at] = text.split(':');
      const way = taxiOf(id!);
      return way ? [{ id: i + 1, kind: 'plane' as const, way, head: () => Math.min(way.meters, way.metersOf(Number(at)) + gone), isBack: false, look: { ...plainLook.plane, model: (['air_0', 'air_1', 'air_2'] as const)[i % 3], main: colours[i % colours.length]! }, loads: [] }] : [];
    });
    if (query.has('roll')) requestAnimationFrame(go);
  };
  go();
});
// &others=rail:205700:passenger,river:21000:barge puts some of others on their lines, each with other colours.
if (query.has('others')) void loadGround().then(async () => {
  const files = { rail: own.train, river: own.boat, air: own.plane };
  const list = await Promise.all(query.get('others')!.split(',').map(async (text, i) => {
    const [line, at, model = 'passenger', back] = text.split(':') as [keyof typeof files, string, string?, string?];
    const { default: { points, meters } } = await files[line].file();
    const kind = ({ rail: 'train', river: 'boat', air: 'plane' } as const)[line];
    return otherOnLand({ id: `o${i}`, kind, model, look: i, isBack: back === 'back', isPlayer: false, parts: [{ startsAt: 0, endsAt: 1, fromMeters: Number(at), toMeters: Number(at) }] }, wayOf(points as [number, number][], meters), 0.5);
  }));
  land.ownTrains = [...land.ownTrains, ...list];
});
const speeds = ([['Real speed', 1], ['4× as in the game', 4]] as const).map(([label, times]) => {
  const button = add('speeds', label, () => { land.quick = times; for (const b of speeds) b.setAttribute('aria-pressed', String(b === button)); });
  button.setAttribute('aria-pressed', String(times === 1));
  return button;
});
const toggle = document.getElementById('toggle')!;
toggle.onclick = () => {
  isTilted = land.isOn = !land.isOn;
  setFlat(!land.isOn);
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
// Whoever takes the map by hand wants to look around alone.
map.getContainer().addEventListener('pointerdown', (e) => { if (ride && !(e.target as HTMLElement).closest('.bar')) setRide(false); });
map.getContainer().addEventListener('wheel', (e) => { if (ride) ride.zoom = Math.max(14.5, Math.min(21, ride.zoom - e.deltaY * 0.0016)); }, { passive: true });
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

/** Under the land in 3D, the normal map has nothing to draw. */
const setFlat = (isWhole: boolean) => { for (const layer of map.getStyle().layers) if (layer.type !== 'background') map.setLayerZoomRange(layer.id, layer.minzoom ?? 0, isWhole ? 24 : layer.type === 'symbol' ? begins + 0.1 : whole + 0.05); };
map.once('style.load', () => setFlat(false));

interface Name { text: string; isPart: boolean; isLarge: boolean; at: [number, number]; long: number; people: number; marker: Marker | null }
const names: Name[] = [];
land.onPlaces = (places) => {
  for (const { place, at } of places) names.push({ text: place.name, isPart: place.isPart, isLarge: place.people > 50_000, at, long: place.name.length * (place.people > 50_000 ? 11 : 8), people: place.people, marker: null });
  names.sort((a, b) => Number(a.isPart) - Number(b.isPart) || b.people - a.people);
  showNames();
};
/** Only the names that one can read are there. The more important one wins where two would lie on each other. */
const showNames = () => {
  const taken: [x: number, y: number, wide: number][] = [];
  const { clientWidth: wide, clientHeight: high } = map.getContainer();
  const zoom = map.getZoom();
  const isNear = land.isOn && zoom > begins + 0.3;
  // From far away, only the names of larger towns
  const least = zoom < 11.8 ? 25_000 : zoom < 12.6 ? 6000 : zoom < 13.5 ? 1200 : 0;
  for (const name of names) {
    let isShown = isNear && taken.length < 26 && name.people >= least && (!name.isPart || zoom > 14.2);
    if (isShown) {
      const { x, y } = map.project(name.at);
      isShown = x > -60 && y > 60 && x < wide + 60 && y < high + 20 && !taken.some(([a, b, long]) => Math.abs(a - x) < (long + name.long) / 2 + 14 && Math.abs(b - y) < 28);
      if (isShown) taken.push([x, y, name.long]);
    }
    if (isShown && !name.marker) {
      const element = document.createElement('div');
      element.className = `name${name.isPart ? ' is-part' : ''}${name.isLarge ? ' is-large' : ''}`;
      element.textContent = name.text;
      name.marker = new Marker({ element, anchor: 'bottom' }).setLngLat(name.at).addTo(map);
    } else if (!isShown && name.marker) { name.marker.remove(); name.marker = null; }
  }
};
setInterval(showNames, 250);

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
const view = query.get('view')?.split(',').map(Number);
if (view?.length === 4) map.jumpTo({ center: [view[0]!, view[1]!], zoom: view[2]!, bearing: view[3]! });
