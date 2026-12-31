import {
  BufferAttribute, BufferGeometry, Color, DirectionalLight, Fog, Frustum, Group, HemisphereLight, InstancedBufferAttribute, InstancedMesh, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, Sphere, SRGBColorSpace, Texture, Vector3, WebGLRenderer,
} from 'three';
import type { Map as MapLibre } from 'maplibre-gl';
import { chance, type Frame, tileOf, zoom as tileZoom } from '../ride/path';
import { createShape } from '../ride/scene/shapes';
import { type Block, cells, heightIn, perTile } from './make';
import { houseSkin, lamps } from './skins';
import type { Place } from './tile';
import { Traffic } from './traffic';
import type { Answer, Order } from './worker';

// The land in 3D over the normal map. Its camera is always exactly the camera of the map, so signs on the map stay where they are.
// Far away, only the map is there. Between two steps of the zoom, the land appears and the map tilts.

/** Where the land begins to appear, and where it is all there. */
export const [begins, whole] = [13.3, 14.1];
/** The map tilts from the first to the second one, up to so many degrees. */
const tilts = { from: 12.7, to: 14.7, most: 60 };
export const pitchAt = (zoom: number) => { const t = Math.max(0, Math.min(1, (zoom - tilts.from) / (tilts.to - tilts.from))); return tilts.most * t * t * (3 - 2 * t); };

interface Shown { key: string; x: number; z: number; block: Block; group: Group; ground: Mesh<BufferGeometry, MeshLambertMaterial>; houses: Mesh; trees: { mesh: InstancedMesh; count: number }[]; pixels: number; isNear: boolean; used: number }
export type Hour = 'day' | 'evening' | 'night';
const hours: Record<Hour, { sun: string; power: number; from: [number, number, number]; sky: string; earth: string; soft: number; air: string; lamps: number }> = {
  day: { sun: '#fff1da', power: 2.7, from: [-0.86, 0.72, 0.2], sky: '#dbe8f2', earth: '#8f8a70', soft: 1.65, air: '#c9d6dd', lamps: 0 },
  evening: { sun: '#ffbd80', power: 3.1, from: [-0.9, 0.42, 0.12], sky: '#c9c4da', earth: '#9a8272', soft: 1.45, air: '#d9b7a0', lamps: 0.55 },
  night: { sun: '#a9bee6', power: 0.75, from: [0.45, 0.75, 0.3], sky: '#6a80ad', earth: '#343a4c', soft: 0.95, air: '#141c2b', lamps: 1 },
};

export interface Numbers { blocks: number; waiting: number; triangles: number; calls: number; perPicture: number; perBlock: number }

export class Map3d {
  readonly canvas = document.createElement('canvas');
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(36.87, 1, 5, 30_000);
  private land = new Group();
  private frame: Frame;
  private blocks = new Map<string, Shown>();
  private empty = new Set<string>();
  private orders = new Map<string, number>();
  private workers: Worker[];
  /** What the workers have made, and what is not on the screen yet. */
  private come: Answer[] = [];
  private sun = new DirectionalLight();
  private soft = new HemisphereLight();
  private skins = { houses: houseSkin(), trees: new MeshLambertMaterial({ vertexColors: true }), vehicles: new MeshLambertMaterial({ vertexColors: true }) };
  private shapes = { fir: createShape('fir', false, false), leafy: createShape('leafy', false, false) };
  private traffic: Traffic;
  private moving = new Group();
  private level: number | null = null;
  private last = 0;
  private request = 0;
  private times: number[] = [];
  private made: number[] = [];
  private painted: number[] = [];
  private sizes: number[] = [];
  private base = { x: 0, z: 0 };
  private plain: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private isSmall = matchMedia('(pointer: coarse)').matches;
  isOn = true;
  /** At least so many milliseconds from one picture to the next, for a computer without a graphics card. */
  rest = 0;
  onPlaces: (places: { place: Place; at: [lon: number, lat: number] }[]) => void = () => {};
  onNumbers: (numbers: Numbers) => void = () => {};

  constructor(private map: MapLibre, urls: { map: string; heights: string }, at: [lon: number, lat: number]) {
    const [x, y] = tileOf(at);
    const size = (40_075_016.7 * Math.cos((at[1] * Math.PI) / 180)) / 2 ** tileZoom;
    this.frame = { left: Math.floor(x), top: Math.floor(y), size };
    this.canvas.className = 'land-3d';
    map.getCanvas().after(this.canvas);
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.isSmall ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.workers = Array.from({ length: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) >> 2)) }, () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
    for (const worker of this.workers) {
      worker.onmessage = ({ data }: MessageEvent<Answer>) => { this.come.push(data); };
      worker.postMessage({ do: 'begin', ...urls, size, isByCard: !this.card.startsWith('no ') } satisfies Order);
    }
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.isSmall ? 1024 : 2048, this.isSmall ? 1024 : 2048);
    this.sun.shadow.bias = -0.00015;
    this.sun.shadow.normalBias = 1.2;
    this.plain = new Mesh(new PlaneGeometry(90_000, 90_000).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: '#94a071' }));
    this.plain.position.y = -60;
    this.traffic = new Traffic(this.skins.vehicles, this.isSmall ? 50 : 130);
    this.moving.add(this.traffic.cars, this.traffic.trucks, this.traffic.own);
    this.scene.add(this.land, this.moving, this.plain, this.sun, this.sun.target, this.soft);
    this.scene.fog = new Fog('#ffffff', 1, 2);
    this.setHour('day');
    this.loop = this.loop.bind(this);
    this.request = requestAnimationFrame(this.loop);
  }

  /** The name of what draws the picture: a graphics card, or the processor if the browser has none. */
  get card(): string {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    if (/swiftshader|basic render|warp|llvmpipe/i.test(name)) return 'no graphics card (slow)';
    return (/ANGLE \([^,]*, ([^,]*?)(?: \(0x| Direct3D| OpenGL|,)/.exec(name)?.[1] ?? name).slice(0, 60);
  }

  setHour(hour: Hour): void {
    const h = hours[hour];
    this.sun.color.set(h.sun);
    this.sun.intensity = h.power;
    this.soft.color.set(h.sky);
    this.soft.groundColor.set(h.earth);
    this.soft.intensity = h.soft;
    this.from.set(...h.from).normalize();
    (this.scene.fog as Fog).color.set(h.air);
    this.scene.background = new Color(h.air);
    this.plain.material.color.set('#94a071').multiplyScalar(hour === 'night' ? 0.12 : hour === 'evening' ? 0.75 : 1);
    lamps.value = h.lamps;
    this.isShadowOld = true;
  }
  private from = new Vector3(0, 1, 0);
  private isShadowOld = true;

  private loop(now: number): void {
    this.request = requestAnimationFrame(this.loop);
    if (now - this.last < this.rest) return;
    const seconds = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const zoom = this.map.getZoom();
    const share = this.isOn ? Math.max(0, Math.min(1, (zoom - begins) / (whole - begins))) : 0;
    this.canvas.style.opacity = String(share);
    // Only see-through and never hidden, because a hidden map does not feel the mouse.
    this.map.getCanvas().style.opacity = share >= 1 ? '0' : '';
    if (!share && !(this.isOn && zoom > begins - 0.5)) return;
    const start = performance.now();
    // New land comes in small portions, so that nobody sees a jerk.
    while (this.come.length && performance.now() - start < 3) this.take(this.come.shift()!);
    this.look(zoom);
    this.traffic.step(seconds, this.middle, Math.min(2600, this.reach), this.heightAt, this.middle);
    if (share) this.renderer.render(this.scene, this.camera);
    this.times.push(performance.now() - start);
    if (this.times.length < 30) return;
    const { render } = this.renderer.info;
    const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
    this.onNumbers({ blocks: this.blocks.size, waiting: this.orders.size, triangles: render.triangles, calls: render.calls, perPicture: average(this.times), perBlock: average(this.made) });
    this.times = [];
  }

  /** Where the own truck is, and where it drives to, in degrees with the clock from the north. */
  truck(): { at: [lon: number, lat: number]; bearing: number } | null {
    const own = this.traffic.ownPlace;
    if (!own) return null;
    const { frame } = this;
    const all = 2 ** tileZoom;
    const [px, py] = [frame.left + own.x / frame.size, frame.top + own.z / frame.size];
    return { at: [(px / all) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / all))) * 180) / Math.PI], bearing: (Math.atan2(own.dx, -own.dz) * 180) / Math.PI };
  }

  private middle = { x: 0, z: 0 };
  private reach = 3000;

  /** Puts the camera where that of the map is, and orders the land that it sees. */
  private look(zoom: number): void {
    const { map, camera, frame } = this;
    const { clientWidth: wide, clientHeight: high } = map.getCanvas();
    if (this.canvas.clientWidth !== wide || this.canvas.clientHeight !== high || camera.aspect !== wide / high) {
      this.renderer.setSize(wide, high, false);
      camera.aspect = wide / high;
    }
    const centre = map.getCenter();
    const [tx, tz] = tileOf([centre.lng, centre.lat]);
    this.middle = { x: (tx - frame.left) * frame.size, z: (tz - frame.top) * frame.size };
    const perPixel = (frame.size * 2 ** tileZoom) / (512 * 2 ** zoom);
    const fov = (map as unknown as { getVerticalFieldOfView?: () => number }).getVerticalFieldOfView?.() ?? 36.87;
    const far = (high / 2 / Math.tan((fov * Math.PI) / 360)) * perPixel;
    const [pitch, bearing] = [(map.getPitch() * Math.PI) / 180, (map.getBearing() * Math.PI) / 180];
    const [dx, dz] = [Math.sin(bearing), -Math.cos(bearing)];
    camera.fov = fov;
    camera.near = Math.max(2, far * 0.05);
    camera.far = far * 9 + 3000;
    camera.position.set(-dx * Math.sin(pitch) * far, Math.cos(pitch) * far, -dz * Math.sin(pitch) * far);
    camera.up.set(dx * Math.cos(pitch), Math.sin(pitch), dz * Math.cos(pitch));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // The ground in the middle of the view is where the map has it.
    const ground = this.heightAt(this.middle.x, this.middle.z);
    if (ground !== null) this.level = this.level === null || Math.abs(ground - this.level) > 400 ? ground : this.level + (ground - this.level) * 0.12;
    const level = this.level ?? 0;
    this.land.position.set(this.base.x - this.middle.x, -level, this.base.z - this.middle.z);
    this.moving.position.y = -level;

    this.reach = Math.max(1700, Math.min(this.isSmall ? 4200 : 7000, far * 2.6));
    const fog = this.scene.fog as Fog;
    [fog.near, fog.far] = [far + this.reach * 0.45, far + this.reach * 0.98];
    this.order(far, high);

    // The shadow follows in whole steps, so that its edges do not tremble.
    const wideShadow = Math.min(1500, Math.max(260, far * 0.85));
    const { camera: eye } = this.sun.shadow;
    const place = `${Math.round(this.middle.x / 40)} ${Math.round(this.middle.z / 40)} ${Math.round(Math.log2(wideShadow) * 6)}`;
    if (place !== this.shadowPlace) {
      this.shadowPlace = place;
      this.shadowAt = { ...this.middle };
      [eye.left, eye.right, eye.top, eye.bottom, eye.near, eye.far] = [-wideShadow, wideShadow, wideShadow, -wideShadow, 10, 9000];
      eye.updateProjectionMatrix();
      this.isShadowOld = true;
    }
    const [sx, sz] = [this.shadowAt.x - this.middle.x, this.shadowAt.z - this.middle.z];
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx + this.from.x * 4000, this.from.y * 4000, sz + this.from.z * 4000);
    this.sun.target.updateMatrixWorld();
    // Vehicles move, so their shadows do, too. Twenty times a second is enough.
    if (this.last - this.shadowDrawn > (this.isShadowOld ? 30 : 60)) {
      this.renderer.shadowMap.needsUpdate = true;
      this.isShadowOld = false;
      this.shadowDrawn = this.last;
    }
  }
  private shadowPlace = '';
  private shadowAt = { x: 0, z: 0 };
  private shadowDrawn = 0;

  private order(far: number, high: number): void {
    const { frame, camera, middle, reach } = this;
    const size = frame.size / perTile;
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const [a, b, n] = [Math.floor(middle.x / size), Math.floor(middle.z / size), Math.ceil((reach + far * 0.6) / size)];
    const wanted: { key: string; column: number; row: number; away: number; isSeen: boolean }[] = [];
    const sphere = new Sphere(new Vector3(), size * 0.85);
    for (let i = a - n; i <= a + n; i++) for (let k = b - n; k <= b + n; k++) {
      sphere.center.set((i + 0.5) * size - middle.x, 0, (k + 0.5) * size - middle.z);
      const away = sphere.center.distanceTo(camera.position);
      if (sphere.center.length() > reach + size) continue;
      const isSeen = frustum.intersectsSphere(sphere);
      if (isSeen || sphere.center.length() < size * 1.6) wanted.push({ key: `${i} ${k}`, column: i, row: k, away, isSeen });
    }
    wanted.sort((p, q) => p.away - q.away);
    const now = performance.now();
    const keep = new Set<string>();
    const perMetre = high / 2 / Math.tan((camera.fov * Math.PI) / 360);
    for (const { key, column, row, away } of wanted) {
      keep.add(key);
      const shown = this.blocks.get(key);
      const isNear = away < 3000;
      // So many points that one on the ground is about one on the screen
      const sharp = (size * perMetre * Math.min(1.5, devicePixelRatio)) / Math.max(150, away - size * 0.5);
      const pixels = sharp > 1500 && !this.isSmall ? 2048 : sharp > 620 ? 1024 : 512;
      if (shown) {
        shown.used = now;
        for (const { mesh, count } of shown.trees) mesh.count = away < 2600 ? count : away < 4500 ? Math.ceil(count * 0.6) : Math.ceil(count * 0.35);
        shown.ground.castShadow = false;
        shown.houses.castShadow = away < far + 2200;
      }
      if (this.empty.has(key) || this.orders.has(key) || this.orders.size >= this.workers.length * 2) continue;
      const x = Math.floor(column / perTile);
      const y = Math.floor(row / perTile);
      const place = { key, x: x + frame.left, y: y + frame.top, column: column - x * perTile, row: row - y * perTile, pixels };
      if (!shown || (isNear && !shown.isNear)) this.tell({ do: 'block', ...place, isNear }, x);
      else if (pixels > shown.pixels) this.tell({ do: 'paint', ...place }, x);
    }
    // Old land goes when there is too much of it.
    const most = this.isSmall ? 60 : 130;
    if (this.blocks.size > most) for (const shown of [...this.blocks.values()].filter((s) => !keep.has(s.key)).sort((p, q) => p.used - q.used).slice(0, this.blocks.size - most)) this.forget(shown);
  }

  private tell(order: Exclude<Order, { do: 'begin' }>, column: number): void {
    this.orders.set(order.key, performance.now());
    // A tile always goes to the same worker, which already knows it.
    this.workers[Math.abs(column + (order.y % 2)) % this.workers.length]!.postMessage(order);
  }

  private take(answer: Answer): void {
    if (answer.did === 'tile') {
      const { frame } = this;
      const [x, z] = [(answer.x - frame.left) * frame.size, (answer.y - frame.top) * frame.size];
      this.traffic.add(`${answer.x} ${answer.y}`, x, z, answer.lanes);
      const all = 2 ** tileZoom;
      const inside = answer.places.filter((p) => p.x >= 0 && p.z >= 0 && p.x < frame.size && p.z < frame.size);
      this.onPlaces(inside.map((place) => {
        const [px, py] = [answer.x + place.x / frame.size, answer.y + place.z / frame.size];
        return { place, at: [(px / all) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / all))) * 180) / Math.PI] };
      }));
      return;
    }
    this.orders.delete(answer.key);
    if (answer.did === 'nothing') return void this.empty.add(answer.key);
    const { key, picture, pixels } = answer;
    if (answer.did === 'paint') {
      const shown = this.blocks.get(key);
      if (!shown) return picture.close();
      this.dress(shown.ground.material, picture);
      shown.pixels = pixels;
      return;
    }
    this.made.push(answer.ms);
    this.painted.push(answer.paintMs);
    this.sizes.push(pixels);
    if (this.made.length > 60) this.made.shift();
    const old = this.blocks.get(key);
    if (old) this.forget(old);
    this.show(key, answer.block, picture, pixels, answer.isNear);
    this.isShadowOld = true;
  }

  private dress(material: MeshLambertMaterial, picture: ImageBitmap): void {
    (material.map?.image as ImageBitmap | undefined)?.close();
    material.map?.dispose();
    const texture = new Texture(picture);
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    texture.anisotropy = this.isSmall ? 2 : 8;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.needsUpdate = true;
    const isFirst = !material.map;
    material.map = texture;
    if (isFirst) material.needsUpdate = true;
  }

  private show(key: string, block: Block, picture: ImageBitmap, pixels: number, isNear: boolean): void {
    const [column, row] = key.split(' ').map(Number) as [number, number];
    const { size, heights, solid, trees } = block;
    const [x, z] = [column * size, row * size];
    const group = new Group();
    group.position.set(x - this.base.x, 0, z - this.base.z);

    const wide = cells + 1;
    const [position, uv, index]: [Float32Array, Float32Array, number[]] = [new Float32Array(wide * wide * 3), new Float32Array(wide * wide * 2), []];
    for (let b = 0; b < wide; b++) for (let a = 0; a < wide; a++) {
      const i = b * wide + a;
      position.set([(a / cells) * size, heights[i]!, (b / cells) * size], i * 3);
      uv.set([a / cells, b / cells], i * 2);
      if (a < cells && b < cells) index.push(i, i + wide + 1, i + 1, i, i + wide, i + wide + 1);
    }
    const shape = new BufferGeometry();
    shape.setAttribute('position', new BufferAttribute(position, 3));
    shape.setAttribute('uv', new BufferAttribute(uv, 2));
    shape.setIndex(index);
    shape.computeVertexNormals();
    const ground = new Mesh(shape, new MeshLambertMaterial());
    ground.receiveShadow = true;
    this.dress(ground.material, picture);

    const walls = new BufferGeometry();
    walls.setAttribute('position', new BufferAttribute(solid.position, 3));
    walls.setAttribute('normal', new BufferAttribute(solid.normal, 4, true));
    walls.setAttribute('color', new BufferAttribute(solid.colour, 4, true));
    walls.setAttribute('uv', new BufferAttribute(solid.uv, 2));
    walls.setIndex(new BufferAttribute(solid.index, 1));
    const houses = new Mesh(walls, this.skins.houses);
    houses.castShadow = houses.receiveShadow = true;
    houses.visible = solid.index.length > 0;
    group.add(ground, houses);

    const shown: Shown = { key, x, z, block, group, ground, houses, trees: [], pixels, isNear, used: performance.now() };
    const colours = { fir: ['#4d7049', '#567b50', '#46683f', '#648658'], leafy: ['#7c9a53', '#8aa75b', '#6d8d4b', '#97ad62', '#83964f'] };
    for (const kind of ['fir', 'leafy'] as const) {
      const list = trees[kind];
      const count = list.length / 6;
      if (!count) continue;
      const mesh = new InstancedMesh(this.shapes[kind], this.skins.trees, count);
      const tones = new Float32Array(count * 3);
      const tone = new Color();
      for (let i = 0; i < count; i++) {
        const [tx, ty, tz, width, high, luck] = list.subarray(i * 6, i * 6 + 6) as unknown as [number, number, number, number, number, number];
        const [cos, sin] = [Math.cos(luck * 40) * width, Math.sin(luck * 40) * width];
        mesh.instanceMatrix.array.set([cos, 0, -sin, 0, 0, high, 0, 0, sin, 0, cos, 0, tx, ty, tz, 1], i * 16);
        tone.set(colours[kind][Math.floor(chance(i, luck * 99) * colours[kind].length)]!).multiplyScalar(0.86 + 0.28 * ((luck * 13) % 1));
        tones.set([tone.r, tone.g, tone.b], i * 3);
      }
      mesh.instanceColor = new InstancedBufferAttribute(tones, 3);
      mesh.castShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      shown.trees.push({ mesh, count });
    }
    this.blocks.set(key, shown);
    this.land.add(group);
  }

  private forget({ key, group, ground, houses, trees }: Shown): void {
    this.blocks.delete(key);
    group.removeFromParent();
    (ground.material.map?.image as ImageBitmap | undefined)?.close();
    ground.material.map?.dispose();
    ground.material.dispose();
    ground.geometry.dispose();
    houses.geometry.dispose();
    for (const { mesh } of trees) mesh.dispose();
  }

  /** The height of the land in the large frame, or null where it is not there yet. */
  heightAt = (x: number, z: number): number | null => {
    const size = this.frame.size / perTile;
    const [a, b] = [Math.floor(x / size), Math.floor(z / size)];
    const shown = this.blocks.get(`${a} ${b}`);
    return shown ? heightIn(shown.block.heights, x / size - a, z / size - b) : null;
  };

  dispose(): void {
    cancelAnimationFrame(this.request);
    for (const worker of this.workers) worker.terminate();
    for (const shown of [...this.blocks.values()]) this.forget(shown);
    this.renderer.dispose();
    this.canvas.remove();
  }
}
