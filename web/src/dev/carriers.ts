import '../styles.css';
import { AmbientLight, Box3, CircleGeometry, Color, DirectionalLight, HemisphereLight, Mesh, MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { createCarrier, createWagon } from '../garage/carriers/build';
import { extrasOf } from '../garage/carriers/extras';
import { Builder } from '../yard/models/kit';
import type { WeatherKind } from '../api';
import { createIcebreaker } from '../ferry/sea/breaker';
import { Sea } from '../map3d/sea';
import { swingOf, waveHeight, wavesFor } from '../sky/waves';
import type { HomeLook } from '../home/decor/catalogue';
import { createFlat, flat } from '../home/models/flat';
import { createCar } from '../garage/cars/build';
import { carModels, carPaint } from '../garage/cars/look';
import { inventedPlate } from '../plates/plate';
import { createLineLand, type LandPlaceView, landPlans } from '../yard/models/lineLand';
import { addStore, addTank } from '../yard/models/linePlots';
import type { YardSize } from '../yard/plan';
import type { BuildingLevel, SiteStep } from '../yard/plots';
import { natureOf } from '../yard/outside';
import { addLoader, addWorks, type LandKind, standIn } from '../yard/models/works';
import { wagonKinds, wagonPaint } from '../garage/carriers/wagons';
import { type CarrierKind, plainLook } from '../garage/carriers/look';

// Only for looking at the models: ?kind=train&around=35&above=14&zoom=1&x=0&loads=24&flying, and with &view as the page of the game shows them

const query = new URLSearchParams(location.search);
const number = (name: string, usual: number) => Number(query.get(name) ?? usual);
// ?wagons=full or ?wagons=empty shows one of each kind in two rows
const wagons = query.get('wagons');
const kind = (query.get('kind') ?? 'train') as CarrierKind;
const look = { ...plainLook[kind], ...Object.fromEntries(['model', 'main', 'second', 'scheme', 'name', 'registration'].flatMap((k) => (query.has(k) ? [[k, query.get(k)!]] : []))), dirt: number('dirt', 0), extras: query.has('extras') ? extrasOf(kind) : [], loads: Array.from({ length: number('loads', 0) }, (_, i) => ['#b5452c', '#2f6f9f', '#4d7a3a', '#c79a2b', '#7a7f86'][i % 5]!) };
const start = performance.now();
const model = query.has('breaker') ? createIcebreaker() : createCarrier(look, query.has('flying')); // &breaker shows the icebreaker
const ms = Math.round(performance.now() - start);
const scene = new Scene();
scene.background = new Color('#a9c3d6');
if (wagons) {
  model.group.clear();
  const loads = ['#b5452c', '#2b2f33', '#2f6f9f', '#ef8a2c', '#3f8f5a', '#c9402f'];
  wagonKinds.forEach((k, i) => { const { group } = createWagon({ kind: k, paint: wagonPaint[k], load: wagons === 'full' ? loads[i]! : null, number: '31 54 456 1 204-7' }); group.position.set(i % 2 ? 8.1 : -8.1, 0, (Math.floor(i / 2) - 1) * 6); model.group.add(group); });
}
// ?cars shows the three small cars of the owner.
if (query.has('cars')) {
  model.group.clear();
  carModels.forEach((id, i) => { const own = createCar({ model: id, main: carPaint[id][0], second: carPaint[id][1], plate: inventedPlate('CZ', i + 3) }); own.group.position.set((i - 1) * 4.6, 0, 0); own.group.rotation.y = (-32 * Math.PI) / 180; own.setLamps(0.1); model.group.add(own.group); });
}
// ?flat=22.5 shows the page's own view of the flat at that hour, with the signs for the memories.
const hour = query.get('flat');
if (hour) {
  const [{ createElement: h }, { createRoot }, { FlatView }] = await Promise.all([import('react'), import('react-dom/client'), import('../home/FlatView')]);
  await import('../styles.css');
  const look: HomeLook = { floor: 'floor-boards', 'walls-living': 'walls-yellow', 'walls-bedroom': 'walls-blue', lamp: 'lamp-shade', kitchen: 'kitchen-simple', table: 'table-round', sofa: 'sofa-two', music: 'music-stove', desk: 'desk-wood', 'rug-living': 'rug-stripes', 'picture-living': 'picture-postcards', 'plant-living': 'plant-fig', bed: 'bed-wide', wardrobe: 'wardrobe-wood', shelf: 'shelf-board', 'rug-bedroom': 'rug-round', curtains: 'curtains-plain', basket: 'basket-plain' };
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:fixed;inset:0;z-index:9';
  const marks = ([['shelf', 'Small models'], ['picture-living', 'Postcards'], ['desk', 'Letters']] as const).map(([slot, text]) => ({ slot, text, onOpen: () => {} }));
  const memories = { letters: 4, postcards: 7, models: [{ kind: 'truck', main: '#c9402f' }, { kind: 'plane', main: '#5fa23f' }] } as const;
  createRoot(host).render(h(FlatView, { look, memories, marks, room: query.get('room') === 'bedroom' ? 'bedroom' : 'living', gameTime: Number(hour) * 3_600_000, free: { left: 0, top: 0, right: innerWidth, bottom: innerWidth < 720 ? 300 : innerHeight } }));
}
// ?home=first shows the empty flat of the player, and ?home=nice or ?home=best the same with furniture.
const home = query.get('home');
if (home) {
  const nice: HomeLook = { floor: 'floor-boards', 'walls-living': 'walls-yellow', 'walls-bedroom': 'walls-blue', lamp: 'lamp-shade', kitchen: 'kitchen-simple', table: 'table-round', sofa: 'sofa-two', music: 'music-radio', desk: 'desk-wood', 'rug-living': 'rug-stripes', 'picture-living': 'picture-mountain', 'plant-living': 'plant-fig', bed: 'bed-wide', wardrobe: 'wardrobe-wood', shelf: 'shelf-board', 'rug-bedroom': 'rug-round', curtains: 'curtains-plain', basket: 'basket-plain' };
  const best: HomeLook = { ...nice, floor: 'floor-oak', 'walls-living': 'walls-green', 'walls-bedroom': 'walls-stripes', lamp: 'lamp-headlight', kitchen: 'kitchen-large', table: 'table-oak', sofa: 'sofa-corner', music: 'music-stove', desk: 'desk-office', 'rug-living': 'rug-road', 'picture-living': 'picture-postcards', 'plant-living': 'plant-lemon', bed: 'bed-good', wardrobe: 'wardrobe-painted', shelf: 'shelf-case', 'rug-bedroom': 'rug-stripes', 'plant-bedroom': 'plant-fig', curtains: 'curtains-red' };
  const kinds = ['truck', 'van', 'train', 'plane', 'boat', 'car', 'truck', 'truck', 'train', 'van', 'boat'] as const;
  const paints = ['#c9402f', '#ffb81c', '#5fa23f', '#2f6fb8', '#1f7f8c', '#c9402f', '#6b5b95', '#e8683a', '#b0413e', '#4f7387', '#39444e'];
  model.group.clear();
  const rooms = createFlat(home === 'first' ? {} : home === 'nice' ? nice : best, { letters: 4, postcards: 11, models: home === 'first' ? [] : kinds.map((kind, i) => ({ kind, main: paints[i]! })) });
  rooms.position.set(-flat.living + 0.7, 0, 2.3);
  model.group.add(rooms);
}
// ?plots=train shows the three levels of the shed and of what keeps the energy.
const plots = query.get('plots') as LandKind | null;
if (plots) {
  const b = new Builder();
  for (const [i, level] of ([1, 2, 3] as const).entries()) { b.place([(i - 1) * 16, 0, -7], {}, () => addStore(b, plots, level, natureOf('summer'))); b.place([(i - 1) * 16, 0, 7], {}, () => addTank(b, plots, level)); }
  model.group.clear();
  model.group.add(b.build());
}
// ?land=train&size=small shows the whole land, and &site=1 to 3 the same while it is built.
const land = query.get('land') as LandKind | null;
if (land) {
  const size = (query.get('size') ?? 'small') as YardSize;
  const step = number('site', 0) as 0 | SiteStep;
  const level = { small: 1, medium: 2, large: 3 }[size] as BuildingLevel;
  const place = (kind: LandPlaceView['kind'], of: BuildingLevel = level): LandPlaceView => (step ? { kind, level: 0, site: { level: of, step } } : { kind, level: of, site: null });
  const plots = (['store', 'tank', null, 'office', 'store', 'store', null, 'store', 'office', 'tank'] as const).map((kind) => (kind ? place(kind) : { kind, level: 0 as const, site: null }));
  const own = createCarrier({ ...plainLook[land] });
  own.setLamps(0.1);
  own.group.position.set(landPlans[size].crane, land === 'boat' ? -1.6 : 0.1, land === 'train' ? -7.2 : land === 'boat' ? 6.4 : 22);
  model.group.clear();
  model.group.add(createLineLand(land, size, { crane: place('crane'), works: place('works'), plots }, natureOf('summer'), { name: 'Oldbear Lines', colours: ['#ffb81c', '#f4f6f7'] }), own.group);
}
// ?works=train shows the three levels of the own workshop and of what loads, with a carrier inside.
const works = query.get('works') as LandKind | null;
if (works) {
  model.group.clear();
  ([1, 2, 3] as const).forEach((level, i) => {
    const b = new Builder();
    b.place([(i - 1) * 74 - 18, 0, 0], {}, () => addWorks(b, works, level));
    b.place([(i - 1) * 74 + 16, 0, 0], {}, () => addLoader(b, works, level));
    const own = createCarrier(plainLook[works]);
    const { x, z, turn } = standIn[works];
    own.group.position.set((i - 1) * 74 - 18 + x, works === 'boat' ? -1.6 : 0.1, z);
    own.group.rotation.y = (turn * Math.PI) / 180;
    own.setLamps(0.1);
    if (works !== 'boat' || i === 2) model.group.add(own.group);
    model.group.add(b.build());
  });
}
scene.add(model.group, new HemisphereLight('#dcebf5', '#8a8f80', 1.5), new AmbientLight('#ffffff', 0.35));
const sun = new DirectionalLight('#fff3dd', 2.6);
const size = new Box3().setFromObject(model.group).getSize(new Vector3());
const reach = Math.max(size.x, size.z) * 0.75;
sun.position.set(reach * 0.6, reach * 1.1, reach * 0.9);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1, far: reach * 4 });
sun.shadow.bias = -0.0006;
scene.add(sun);
const floor = new Mesh(new PlaneGeometry(600, 600).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: kind === 'boat' ? '#5d8aa3' : '#8d928c' }));
floor.receiveShadow = true;
if (home) floor.position.y = -0.27;
if (land) floor.position.y = land === 'boat' ? -1.9 : -0.4;
scene.add(floor);
model.setLamps(number('lamps', 0.3));
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
document.body.append(renderer.domElement);
const camera = new PerspectiveCamera(28, 1, 0.1, 2000);
function draw(around: number, above: number, zoom: number, x: number, y: number): void {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  const far = ((Math.max(size.x / camera.aspect, size.y * 1.6, size.z) / 2 / Math.tan((14 * Math.PI) / 180)) * 1.12) / zoom;
  const [a, b] = [(around * Math.PI) / 180, (above * Math.PI) / 180];
  const middle = new Vector3(x, y, 0);
  camera.position.set(middle.x + Math.sin(a) * Math.cos(b) * far, middle.y + Math.sin(b) * far, Math.cos(a) * Math.cos(b) * far);
  camera.lookAt(middle);
  renderer.render(scene, camera);
}
// ?sky=clear&hour=14&season=summer&look=40,12 shows only the sky of a ride: the weather, and where one looks in degrees round and up. next=rain for tomorrow.
const weather = query.get('sky');
if (weather) {
  const [{ Heaven }, { airOf, duskAt, isSunUp, lightOn }, { skyOf }, { Color, Fog }] = await Promise.all([import('../ride/scene/heaven'), import('../ride/weather'), import('../sky/sky'), import('three')]);
  const [at, season] = [number('hour', 14), (query.get('season') ?? 'summer') as 'summer'];
  const outside = { kind: weather as WeatherKind, season, ...(weather === 'rain' && { rain: 0.7 }), ...(weather === 'storm' && { rain: 0.9 }), ...(weather === 'snow' && { snowfall: 0.7, snow: 0.8 }), ...(weather === 'fog' && { fog: 0.6 }) };
  const [air, [round, above]] = [airOf(outside, at), (query.get('look') ?? '40,12').split(',').map(Number) as [number, number]];
  const light = lightOn(at, outside, air);
  const heaven = new Heaven(query.has('small'));
  const sky = new Scene();
  const ground = new Mesh(new CircleGeometry(4000, 48), new MeshLambertMaterial({ color: weather === 'snow' ? '#e8edf0' : '#7a9858' }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -3;
  const sun = new DirectionalLight(new Color(...light.sun), light.sunPower); sun.position.set(...light.from);
  sky.fog = new Fog(new Color().setRGB(...light.horizon, SRGBColorSpace), 200, 2200);
  // &ship=60 puts the sea ship with so many containers on the open sea, and &wind=70 is the wind in km/h. &ice=0.6 for the winter.
  const windy = { from: number('windfrom', 250), kmh: number('wind', 40) };
  const [waves, water] = [wavesFor(windy), query.has('ship') ? new Sea(query.has('small')) : null];
  const ship = water && createCarrier({ ...plainLook.boat, model: 'sea_1', name: 'Racek', loads: Array.from({ length: number('ship', 60) }, (_, i) => ['#b3402f', '#7d8488', '#c99a2e', '#4d7f3a', '#35699c'][i % 5]!) });
  if (water && ship) { ground.visible = false; sky.add(water.mesh, ship.group); }
  sky.add(heaven.group, ground, sun, new HemisphereLight(new Color(...light.above), new Color(...light.below), light.softPower));
  heaven.paint({ light, air, dusk: duskAt(at, outside, air), isSun: isSunUp(at, outside), night: light.lamps, phase: 1, sky: skyOf({ kind: outside.kind, season, ...(query.get('next') && { next: query.get('next') as WeatherKind }), luck: [number('luck', 0.5), 0.5] }, at) });
  const eye = new PerspectiveCamera(number('wide', 55), innerWidth / innerHeight, 0.5, 6000);
  renderer.setSize(innerWidth, innerHeight);
  heaven.resize(innerHeight, 1);
  const show = (seconds: number) => {
    if (water && ship) {
      const [a, b] = [(number('around', 35) * Math.PI) / 180, (number('above', 9) * Math.PI) / 180];
      const far = number('far', 190);
      eye.position.set(Math.cos(a) * Math.cos(b) * far, 9 + Math.sin(b) * far, Math.sin(a) * Math.cos(b) * far);
      const { up, pitch, roll } = swingOf(waves, { x: 0, z: 0 }, [1, 0], { long: 118, wide: 18 }, seconds, 0.6);
      ship.group.position.y = up;
      ship.group.rotation.set(roll, 0, pitch, 'YZX');
      const c = heaven.colours;
      water.move(waves, waveHeight(windy.kmh), eye.position, { x: eye.position.x, z: eye.position.z }, 0, seconds, { sky: new Color().setRGB(...light.sky, SRGBColorSpace).lerp(c.air, 0.35), air: c.air, lit: new Color().setRGB(...light.sun, SRGBColorSpace), from: c.from, bright: Math.min(1, light.sunPower / 2.4), shine: Math.max(0, 1 - Math.max(0, air.cover - 0.45) * 2) }, number('ice', 0), { x: 0, z: 0, ahead: [1, 0], long: 118, wide: 18, speed: number('speed', 1) });
    }
    heaven.move(eye.position, 0, 0, seconds);
    const [a, b] = [(round * Math.PI) / 180, (above * Math.PI) / 180];
    if (ship) eye.lookAt(0, 11, 0); else eye.lookAt(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b));
    renderer.render(sky, eye);
  };
  show(number('at', 100));
  Object.assign(window, { show, facts: { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls } });
}
if (query.has('view')) {
  const [{ createElement: h }, { createRoot }, { CarrierPicture, CarrierView }] = await Promise.all([import('react'), import('react-dom/client'), import('../garage')]);
  renderer.domElement.remove();
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;background:#1b2129';
  document.body.append(box);
  createRoot(box).render([h(CarrierView, { key: 'view', look, names: { hull: 'Hull', motors: 'Motors', engine: 'Engine' }, onSelectPart: () => {} }), h('div', { key: 'small', style: { position: 'absolute', left: 8, top: 8, background: '#2a323c' } }, h(CarrierPicture, { carrier: look, width: 200, height: 110, alt: '' }))]);
}
if (!weather) draw(number('around', 35), number('above', 14), number('zoom', 1), number('x', 0), number('y', size.y * 0.42));
if (!weather) Object.assign(window, { draw, facts: { ms, triangles: (model.body.geometry.getIndex()?.count ?? 0) / 3, size: size.toArray().map((v) => Math.round(v * 10) / 10) } });
