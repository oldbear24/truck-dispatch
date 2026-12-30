// Only for development: one place of a ride along, as a still picture. A test program puts the road into `window.way` first, see real.ts for its form.
// /src/dev/ride.html?at=280&view=behind&hour=14&season=summer, or view=above for a look from high behind the truck
import '@fontsource-variable/sofia-sans-semi-condensed';
import type { RoutePoint } from '../api';
import { placeOf, Seen } from '../ride/camera';
import { createPath } from '../ride/path';
import { RideScene } from '../ride/scene/RideScene';
import type { Season } from '../yard/outside';

const query = new URLSearchParams(location.search);
const number = (name: string, otherwise = 0) => Number(query.get(name) ?? otherwise);
const { way, map } = window as unknown as { way: RoutePoint[]; map?: string };
const path = createPath(way, 60);
const at = number('at');
const view = query.get('view') ?? 'behind';
const host = document.getElementById('root')!;
Object.assign(host.style, { position: 'fixed', inset: '0' });

if (view === 'above') Seen.prototype.has = () => true; // it leaves out what its own camera does not see
const scene = await RideScene.open(host, {
  route: way, vehicle: { model: 'regional' }, trailer: { model: 'curtain' }, driver: null, cities: [], outside: { season: (query.get('season') ?? 'summer') as Season }, view: view === 'beside' ? 'beside' : 'behind', isCalm: true,
  map: map ?? `${location.origin}/tiles/region.pmtiles`, heights: `${location.origin}/heights`, plan: { driven: () => path.driven[at]! }, speed: 4, now: () => 1e12, gameTime: () => number('hour', 14) * 3_600_000,
  onStatus: () => {}, onLost: () => console.error('lost'),
}, () => false);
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
Object.assign(window, { isOpen: scene !== null });
