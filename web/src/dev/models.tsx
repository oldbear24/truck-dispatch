// Only for development: many models in one picture, each beside a person of 1.80 m. A test program puts the list into `window.items` first.
import '@fontsource-variable/sofia-sans-semi-condensed';
import { Vector3 } from 'three';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { Model } from '../garage/models/model';
import { buildService, type ServiceLook, wornBy } from '../garage/models/service';
import { paintPhoto } from '../garage/view/photo';
import { Stage } from '../garage/view/Stage';
import { Walker } from '../ride/scene/driver';

interface Item {
  title: string;
  vehicle?: Vehicle;
  trailer?: Vehicle;
  service?: ServiceLook;
  /** Degrees around the vehicle and above the ground, and how near. */
  around?: number;
  above?: number;
  zoom?: number;
  /** What it looks at. */
  at?: [number, number, number];
  /** Where the person stands, and where he looks to. */
  person?: [x: number, z: number, turn: number];
  lamps?: number;
  /** The number of an ad: the photo of its seller instead. */
  ad?: number;
  /** The same without a graphics card. */
  isFlat?: boolean;
}
const { items, columns = 3, size = [480, 320] } = window as unknown as { items: Item[]; columns?: number; size?: [number, number] };

await document.fonts.load('700 40px "Sofia Sans Semi Condensed Variable"');
const [wide, high] = size;
const canvas = document.createElement('canvas');
const stage = new Stage(canvas);
stage.resize({ width: wide, height: high }, 1);
const root = document.getElementById('root')!;
Object.assign(document.body.style, { margin: '0', background: '#e9edf0', font: '600 15px "Sofia Sans Semi Condensed Variable"' });
Object.assign(root.style, { display: 'grid', gridTemplateColumns: `repeat(${columns}, ${wide}px)`, gap: '4px' });
const { scene, camera, renderer } = stage as unknown as { scene: import('three').Scene; camera: import('three').PerspectiveCamera; renderer: import('three').WebGLRenderer };

for (const { title, vehicle, ad, isFlat } of items) {
  if (ad === undefined) continue;
  const shown = document.createElement('canvas');
  const start = performance.now();
  paintPhoto(shown, isFlat ? null : stage, vehicle!, ad, { width: wide, height: high });
  const time = performance.now() - start;
  shown.style.display = 'block';
  shown.title = `${title} ${Math.round(time)} ms`;
  root.append(shown);
}

for (const { title, vehicle, trailer, service, around = 35, above = 14, zoom = 1, at, person, lamps = 0, ad } of items) {
  if (ad !== undefined) continue;
  const model = service ? new Model(buildService(service), [wornBy(service)]) : Model.of(vehicle!, trailer);
  stage.put(model);
  model.setLamps(lamps);
  const walker = new Walker({ face: 1234, age: 40 });
  // 1.80 m with the cap
  walker.group.scale.setScalar(1.8 / 1.86);
  walker.group.visible = true;
  const { min, max } = model.box;
  const [x, z, turn] = person ?? [max.x + 0.5, max.z + 0.7, 200];
  walker.group.position.set(x, 0, z);
  walker.group.rotation.y = (turn * Math.PI) / 180;
  scene.add(walker.group);
  const target = at ? new Vector3(...at) : new Vector3((min.x + max.x) / 2, (min.y + max.y) / 2 - 0.1, 0);
  const far = Math.hypot(max.x - min.x, max.y, max.z - min.z) * 1.32 / zoom;
  const [a, h] = [(around * Math.PI) / 180, (above * Math.PI) / 180];
  camera.aspect = wide / high;
  camera.near = 0.1;
  camera.far = 200;
  camera.position.set(target.x + far * Math.cos(a) * Math.cos(h), target.y + far * Math.sin(h), target.z + far * Math.sin(a) * Math.cos(h));
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
  const box = document.createElement('div');
  box.style.position = 'relative';
  const shown = Object.assign(document.createElement('canvas'), { width: wide, height: high });
  shown.style.display = 'block';
  shown.getContext('2d')!.drawImage(canvas, 0, 0);
  const name = Object.assign(document.createElement('span'), { textContent: title });
  Object.assign(name.style, { position: 'absolute', left: '8px', top: '6px', padding: '1px 7px', background: '#ffffffd0', borderRadius: '6px' });
  box.append(shown, name);
  root.append(box);
  scene.remove(walker.group);
  walker.dispose();
}
Object.assign(window, { isOpen: true });
