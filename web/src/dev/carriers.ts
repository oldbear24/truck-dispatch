import '../styles.css';
import { AmbientLight, Box3, Color, DirectionalLight, HemisphereLight, Mesh, MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGLRenderer } from 'three';
import { createCarrier, createWagon } from '../garage/carriers/build';
import { extrasOf } from '../garage/carriers/extras';
import { Builder } from '../yard/models/kit';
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
const model = createCarrier(look, query.has('flying'));
const ms = Math.round(performance.now() - start);
const scene = new Scene();
scene.background = new Color('#a9c3d6');
if (wagons) {
  model.group.clear();
  const loads = ['#b5452c', '#2b2f33', '#2f6f9f', '#ef8a2c', '#3f8f5a', '#c9402f'];
  wagonKinds.forEach((k, i) => { const { group } = createWagon({ kind: k, paint: wagonPaint[k], load: wagons === 'full' ? loads[i]! : null, number: '31 54 456 1 204-7' }); group.position.set(i % 2 ? 8.1 : -8.1, 0, (Math.floor(i / 2) - 1) * 6); model.group.add(group); });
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
if (query.has('view')) {
  const [{ createElement: h }, { createRoot }, { CarrierPicture, CarrierView }] = await Promise.all([import('react'), import('react-dom/client'), import('../garage')]);
  renderer.domElement.remove();
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;background:#1b2129';
  document.body.append(box);
  createRoot(box).render([h(CarrierView, { key: 'view', look, names: { hull: 'Hull', motors: 'Motors', engine: 'Engine' }, onSelectPart: () => {} }), h('div', { key: 'small', style: { position: 'absolute', left: 8, top: 8, background: '#2a323c' } }, h(CarrierPicture, { carrier: look, width: 200, height: 110, alt: '' }))]);
}
draw(number('around', 35), number('above', 14), number('zoom', 1), number('x', 0), number('y', size.y * 0.42));
Object.assign(window, { draw, facts: { ms, triangles: (model.body.geometry.getIndex()?.count ?? 0) / 3, size: size.toArray().map((v) => Math.round(v * 10) / 10) } });
