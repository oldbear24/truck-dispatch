// Only for development: one place of a ride along, as a still picture. A test program puts the road into `window.way` first, see real.ts for its form.
// /src/dev/ride.html?at=280&view=behind&hour=14&season=summer, or view=above for a look from high behind the truck
import '@fontsource-variable/sofia-sans-semi-condensed';
import type { RoutePoint, WeatherKind } from '../api';
import { careParts } from '../garage/catalogue/maintenance';
import type { VehicleId } from '../garage/catalogue/vehicles';
import { placeOf, Seen } from '../ride/camera';
import { createPath } from '../ride/path';
import { RideScene } from '../ride/scene/RideScene';
import type { RideStage } from '../ride/stages';
import type { Season } from '../yard/outside';

const query = new URLSearchParams(location.search);
const number = (name: string, otherwise = 0) => Number(query.get(name) ?? otherwise);
const { way, map } = window as unknown as { way: RoutePoint[]; map?: string };
const path = createPath(way, 60);
let at = number('at');
const view = query.get('view') ?? 'behind';
const stage = query.get('stage');
// With model=courier or another one, and alone for no trailer, and snow=1, snowfall=1 or rain=1. With stage=repair: by=own, neighbour, quick or cheap, and help=-60 for a minute after it has come
// With soon=110, the truck still drives and is that many samples away from the place.
const soon = number('soon');
const startsAt = soon ? 1e12 + (path.driven[at + soon]! - path.driven[at]!) / 4 : 0;
const helps: Record<string, RideStage['help']> = {
  own: { kind: 'own', colours: ['#2f6fb8', '#ffd23c'], name: 'Helper', sign: 'Novak Transport' }, neighbour: { kind: 'neighbour', colours: ['#5fa23f', '#f3e6c3'], name: 'Lucy', sign: 'Green Wheels' },
};
const host = document.getElementById('root')!;
Object.assign(host.style, { position: 'fixed', inset: '0' });

if (view === 'above') Seen.prototype.has = () => true; // it leaves out what its own camera does not see
// With live=1 the truck drives as in the game, to measure the time to the first picture and the frames.
const isLive = query.has('live');
/** With fit=5, the vehicle and its trailer are nearly wrecks. */
const worn = query.has('fit') ? { condition: Object.fromEntries(Object.keys(careParts).map((part) => [part, number('fit')])), dirt: 0.6 } : {};
const start = performance.now();
const scene = await RideScene.open(host, {
  route: way, vehicle: { ...worn, ...(query.has('parts') && { parts: Object.fromEntries(query.get('parts')!.split(',').map((pair) => pair.split(':'))) }), plate: { country: 'DE', text: 'M TD 2041' }, model: (query.get('model') ?? 'regional') as VehicleId }, trailer: query.has('alone') ? null : { ...worn, model: 'curtain', plate: { country: 'DE', text: 'M TD 2077' } }, driver: null, cities: [], outside: { season: (query.get('season') ?? 'summer') as Season, snow: number('snow'), snowfall: number('snowfall'), rain: number('rain'), fog: number('fog'), ...(query.has('kind') && { kind: query.get('kind') as WeatherKind }) }, view: view === 'beside' || view === 'bird' ? view : 'behind', isCalm: !isLive,
  map: map ?? `${location.origin}/tiles/region.pmtiles`, heights: `${location.origin}/heights`, plan: { driven: () => path.driven[at]! + (isLive ? (performance.now() - start) * 4 : 0), ...(stage && { stages: () => [...(soon ? [{ kind: 'driving', startsAt: 1e12, endsAt: startsAt, from: path.driven[at]!, to: path.driven[at + soon]! } as RideStage] : []), { kind: stage, startsAt, endsAt: 1e12 + number('rest', 200) * 1000, from: path.driven[at + soon]!, to: path.driven[at + soon]!, ...(stage === 'service' && { level: number('level', 1) }), ...(stage === 'trouble' && { cause: query.get('cause') ?? 'fallen_tree' }), ...(stage === 'repair' && { cause: query.get('cause') ?? 'flat_tyre', helpAt: 1e12 + number('help', -60) * 1000, isQuick: query.get('by') !== 'cheap', help: helps[query.get('by') ?? ''] }) } as unknown as RideStage] }) }, speed: 4, now: () => (isLive ? Date.now() : 1e12), gameTime: () => number('hour', 14) * 3_600_000,
  onStatus: () => {}, onLost: () => console.error('lost'),
}, () => false);
const opened = performance.now() - start;
// The ride begins after some seconds, even if the land is not there yet. On a slow computer a picture has to wait longer.
if (scene && !isLive) {
  const inner = scene as unknown as { prepare: () => boolean; scenery: { news: () => Promise<unknown> } };
  while (!inner.prepare()) await inner.scenery.news();
  scene.resize(innerWidth, innerHeight);
}
if (view === 'above' && scene) {
  // The scene does not know this view, so its camera goes there after everything else is in its place.
  const inner = scene as unknown as { place: (now: number, isAll: boolean) => void; scenery: { heightAt: (at: number) => number }; camera: { position: { set: (x: number, y: number, z: number) => void }; lookAt: (x: number, y: number, z: number) => void; fov: number; updateProjectionMatrix: () => void } };
  const place = inner.place.bind(scene);
  inner.place = (now, isAll) => {
    place(now, isAll);
    const base = placeOf(path, at, { ahead: 0, side: 0, up: 0 }, inner.scenery.heightAt);
    const seen = (ahead: number, side: number, up: number) => placeOf(path, at, { ahead, side, up }, inner.scenery.heightAt).map((v, i) => v - base[i]!) as [number, number, number];
    inner.camera.position.set(...seen(-number('back', 60), number('side', -12), number('up', 42)));
    inner.camera.lookAt(...seen(number('ahead', 22), 0, 0));
    inner.camera.fov = 50;
    inner.camera.updateProjectionMatrix();
  };
  scene.resize(innerWidth, innerHeight);
}
/** Goes to another place of the same road, for many pictures in one page. */
const goTo = async (sample: number, seen?: 'beside' | 'behind' | 'bird') => {
  at = sample;
  if (seen) scene!.setView(seen);
  const inner = scene as unknown as { prepare: () => boolean; scenery: { news: () => Promise<unknown> } };
  scene!.resize(innerWidth, innerHeight);
  while (!inner.prepare()) await inner.scenery.news();
  scene!.resize(innerWidth, innerHeight);
};
Object.assign(window, { isOpen: scene !== null, opened, scene, goTo });
