import {
  DataTexture, NearestFilter, RedFormat,
  BufferAttribute, BufferGeometry, Color, DirectionalLight, Fog, Frustum, Group, HemisphereLight, InstancedBufferAttribute, InstancedMesh, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, Sphere, SRGBColorSpace, Texture, Vector3, WebGLRenderer,
} from 'three';
import { LngLat, type LngLatLike, type Map as MapLibre, Point } from 'maplibre-gl';
import { type CarOnLand, isSlow, type LandOnMap, type OnLand, type SpotOnLand, type TrainOnLand, type YardOnLand, yardsPlaced } from '../map/land';
import type { Light } from '../yard/light';
import { type Outdoors, under } from '../yard/models/materials';
import { lightFor, natureOf, type Outside, type Season, weatherOf } from '../yard/outside';
import { Fleet } from './fleet';
import { Planes } from './planes';
import { Routes } from './routes';
import { type Frame, tileOf, zoom as tileZoom } from '../ride/path';
import { createShape } from '../ride/scene/shapes';
import { farCells } from './far';
import { type Block, cells, heightIn, perTile } from './make';
import { groundSkin, houseSkin, lamps, snow, treeSkin, wet } from './skins';
import { isCalm } from '../motion';
import { Showers } from '../ride/scene/showers';
import type { Place } from './tile';
import { Traffic } from './traffic';
import { Heaven } from '../ride/scene/heaven';
import { airOf, duskAt, isSunUp, lightOn } from '../ride/weather';
import { luckOf, type Sky, skyOf } from '../sky/sky';
import { Clouds, deckOf, isAbove } from './clouds';
import { OwnTrains } from './ownTrains';
import { Trains } from './trains';
import { Berths } from './berths';
import { Helpers } from './helpers';
import { freeSide, type Seat, viewFrom } from './seat';
import { roadsideAt } from './roadside';
import { Spots } from './spots';
import { Lands } from './lands';
import { yardId, Yards } from './yards';
import type { Answer, Spot, Order } from './worker';
import { later, soon, stepsAhead } from './ahead';
import { tileMetres } from './plans';

// The land in 3D over the normal map. Its camera is always exactly the camera of the map, so signs on the map stay where they are.
// Far away, only the map is there. Between two steps of the zoom, the land appears and the map tilts.

/** Where the land begins to appear, and where it is all there. */
export const [begins, whole] = [10.9, 11.6];
/** A piece of land that failed is asked for again after so many milliseconds. */
const asksAgain = 5000;
/** Whoever rides along gets a seat after so many milliseconds, also if nobody knows yet how high the land is there. */
const seatAfter = 12_000;
/** So many pieces of land can be made before somebody gets there. */
const mostAhead = 90;
/** The map tilts from the first to the second one, up to so many degrees. */
const tilts = { from: 10.6, to: 13.6, most: 60 };
export const pitchAt = (zoom: number) => { const t = Math.max(0, Math.min(1, (zoom - tilts.from) / (tilts.to - tilts.from))); return tilts.most * t * t * (3 - 2 * t); };

interface Shown { key: string; x: number; z: number; block: Block; group: Group; ground: Mesh<BufferGeometry, MeshLambertMaterial>; houses: Mesh; trees: { mesh: InstancedMesh; count: number }[]; pixels: number; isNear: boolean; low: number; used: number }
/** A whole tile for the distance. Where single blocks are there, it has holes for them. */
interface ShownFar { key: string; x: number; y: number; mesh: Mesh<BufferGeometry, MeshLambertMaterial>; heights: Float32Array; holes: DataTexture; pixels: number; used: number }
/** So far in the box of rain and snow is the middle of the map, in its own metres. */
const boxFor = 22;

export interface Numbers { blocks: number; waiting: number; triangles: number; calls: number; perPicture: number; perBlock: number }

/** The shape of the ground from its heights. */
function gridOf(heights: Float32Array, cells: number, size: number): BufferGeometry {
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
  return shape;
}
/** No vehicle of the company has this number. */
const carId = -1;

export class Map3d {
  readonly canvas = document.createElement('canvas');
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(36.87, 1, 5, 30_000);
  private land = new Group();
  private frame: Frame;
  private blocks = new Map<string, Shown>();
  private fars = new Map<string, ShownFar>();
  private farLand = new Group();
  private open = { value: 1 };
  private empty = new Set<string>();
  private orders = new Map<string, number>();
  private workers: Helpers;
  /** What could not be made, and when. */
  private failed = new Map<string, number>();
  /** What the workers have made, and what is not on the screen yet. */
  private come: Answer[] = [];
  private sun = new DirectionalLight();
  private soft = new HemisphereLight();
  private skins = { houses: houseSkin(), trees: treeSkin(), vehicles: new MeshLambertMaterial({ vertexColors: true }) };
  private shapes: Record<'fir' | 'leafy', BufferGeometry>;
  private traffic: Traffic;
  private trains: Trains;
  private lines: OwnTrains;
  ownTrains: readonly TrainOnLand[] = [];
  private planes: Planes;
  private yards: Yards;
  private lands: Lands;
  private showers: Showers;
  /** Rain and snow that fall now, how far the camera has moved between them, and where it was. */
  private falls = { rain: 0, snowfall: 0 };
  private drift = { sum: new Vector3(), last: new Vector3() };
  private spots: Spots;
  private berths: Berths;
  private fleet = new Fleet();
  private routes = new Routes();
  private vehicles: readonly OnLand[] = [];
  /** The own small car of the player. */
  ownCar: CarOnLand | null = null;
  /** The roads of the game have to be laid on the land again. */
  private areRoutesOld = true;
  private laid = { at: 0, x: 0, z: 0 };
  /** The sample has one truck of its own that one can follow. The game has real ones. */
  hasGuest = false;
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

  constructor(private map: MapLibre, urls: { map: string; heights: string }, at: [lon: number, lat: number], season: Season = 'spring', yards: readonly YardOnLand[] = [], spots: Promise<readonly SpotOnLand[]> | readonly SpotOnLand[] = [], lands: readonly LandOnMap[] = []) {
    const concrete = new MeshLambertMaterial({ color: '#9b9a92' });
    this.yards = new Yards(season, concrete);
    this.spots = new Spots(season, concrete);
    this.berths = new Berths(season, concrete);
    this.showers = new Showers(matchMedia('(pointer: coarse)').matches);
    this.yards.list = yards;
    this.lands = new Lands(season, concrete);
    this.lands.list = lands;
    this.shapes = { fir: createShape('fir', false, false), leafy: createShape('leafy', false, natureOf(season).isBare) };
    const [x, y] = tileOf(at);
    const size = tileMetres(at[1], tileZoom);
    this.frame = { left: Math.floor(x), top: Math.floor(y), size };
    this.canvas.className = 'land-3d';
    map.getCanvas().after(this.canvas);
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.isSmall ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.workers = new Helpers(Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) >> 2)), () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), (answer) => { this.come.push(answer); }, () => this.orders.clear());
    this.workers.tellAll({ do: 'begin', ...urls, size, isByCard: !this.card.startsWith('no '), season });
    // What never changes comes first, so that a new yard moves nothing else.
    const own = [...yards].sort((a, b) => a.id - b.id).map(({ id, at, size: s }): Spot => ({ id: yardId(id), kind: `yard-${s}`, at }));
    for (const { id, kind, size: s, along, near } of [...lands].sort((a, b) => (a.id < b.id ? -1 : 1))) own.push({ id, kind: `${kind}-land-${s}`, at: along[0]!, along, ...(near && { near }) });
    const send = (list: readonly SpotOnLand[]) => this.workers.tellAll({ do: 'spots', spots: [...list, ...own] });
    Promise.resolve(spots).then(send, () => send([]));
    this.sun.castShadow = true;
    const points = this.isSmall ? 1024 : this.card.startsWith('no ') ? 2048 : 4096;
    this.sun.shadow.mapSize.set(points, points);
    this.sun.shadow.bias = -0.00015;
    this.sun.shadow.normalBias = 1.2;
    this.plain = new Mesh(new PlaneGeometry(90_000, 90_000).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: '#94a071', depthTest: false, depthWrite: false }));
    // It is painted first and lies behind everything, also behind a valley that is deeper than it.
    this.plain.renderOrder = -100;
    this.plain.frustumCulled = false;
    this.plain.position.y = -60;
    this.traffic = new Traffic(this.skins.vehicles, this.isSmall ? 50 : 130);
    this.trains = new Trains(this.skins.vehicles, this.isSmall ? 1 : 4);
    this.lines = new OwnTrains(this.skins.vehicles);
    this.planes = new Planes(this.skins.vehicles, this.isSmall ? 1 : 3, this.isSmall ? 1 : 2);
    this.moving.add(this.trains.group, this.lines.group, ...this.traffic.under, this.traffic.cars, this.traffic.trucks, this.traffic.own);
    this.scene.add(this.showers.group, this.yards.group, this.lands.group, this.spots.group, this.berths.group, this.planes.group, this.fleet.group, this.routes.group, this.farLand, this.land, this.moving, this.plain, this.sun, this.sun.target, this.soft);
    this.scene.fog = new Fog('#ffffff', 1, 2);
    this.shine(12, { season });
    this.loop = this.loop.bind(this);
    this.request = requestAnimationFrame(this.loop);
  }

  /** The name of what draws the picture: a graphics card, or the processor if the browser has none. */
  get card(): string {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    if (isSlow(name)) return 'no graphics card (slow)';
    return (/ANGLE \([^,]*, ([^,]*?)(?: \(0x| Direct3D| OpenGL|,)/.exec(name)?.[1] ?? name).slice(0, 60);
  }

  /** The light for an hour of the game, the season and the weather. `day` decides about the wind. */
  shine(hour: number, outside: Outside, day = 0): void {
    this.today = { hour, outside, day };
    this.light();
  }
  private today: { hour: number; outside: Outside; day: number } = { hour: 12, outside: {}, day: 0 };
  /** A plane above the clouds is in the sun, whatever the weather is below. */
  private isOver = false;
  private heaven: Heaven | null = null;
  private clouds: Clouds | null = null;
  private sky: Sky = skyOf({}, 12);

  private light(): void {
    const { hour, day } = this.today;
    const { rain: _, snowfall: __, fog: ___, kind, ...rest } = this.today.outside;
    const outside: Outside = this.isOver ? { ...rest, kind: 'clear' } : this.today.outside;
    const light: Light = lightFor(hour, outside);
    const weather = weatherOf(outside);
    this.sky = skyOf({ ...(kind && { kind }), ...(rest.season && { season: rest.season }), ...(rest.next && { next: rest.next }), luck: luckOf(day, rest.airLuck) }, hour);
    if (this.heaven) {
      const air = airOf(outside, hour);
      // A plane has the low clouds around itself, and only the others in its sky.
      const layers = this.seat?.kind === 'plane' ? this.sky.layers.filter((l) => l.kind === 'cirrus' || l.kind === 'cumulonimbus') : this.sky.layers;
      this.heaven.paint({ light: lightOn(hour, outside, air), air, dusk: duskAt(hour, outside, air), isSun: isSunUp(hour, outside), night: light.lamps, phase: 1, sky: { ...this.sky, layers } });
    }
    const before = this.from.clone();
    this.sun.color.setRGB(...light.sun, SRGBColorSpace);
    this.sun.intensity = light.sunPower * 0.9;
    this.soft.color.setRGB(...light.above, SRGBColorSpace);
    this.soft.groundColor.setRGB(...light.below, SRGBColorSpace);
    // Snow throws much light back, and the picture would be too bright.
    this.soft.intensity = light.softPower * 1.28 * (1 - 0.24 * weather.snow);
    // The sun stands never so low that all streets lie in the shade.
    this.from.set(light.from[0], Math.max(light.from[1], 0.34), light.from[2]).normalize();
    const air = new Color().setRGB(...light.horizon, SRGBColorSpace).lerp(new Color().setRGB(...light.sky, SRGBColorSpace), 0.2);
    (this.scene.fog as Fog).color.copy(air);
    this.scene.background = air;
    this.mist = weather.fog;
    lamps.value = light.lamps;
    snow.value = weather.snow;
    wet.value = weather.rain * (1 - weather.snow);
    this.falls = { rain: weather.rain, snowfall: weather.snowfall };
    this.outdoors = { lamps: light.lamps, snow: weather.snow, wet: weather.rain, sky: light.horizon };
    this.bright = Math.min(1, 0.2 + light.sunPower / 3);
    this.plain.material.color.set('#94a071').lerp(new Color('#e8edf0'), weather.snow).multiplyScalar(this.bright);
    if (before.distanceTo(this.from) > 0.012) this.shadowAt = null;
  }
  private mist = 0;
  private outdoors: Outdoors = { lamps: 0, snow: 0, wet: 0, sky: [0, 0, 0] };
  private toLand = (at: readonly [number, number]): { x: number; z: number } => {
    const [x, y] = tileOf(at);
    return { x: (x - this.frame.left) * this.frame.size, z: (y - this.frame.top) * this.frame.size };
  };

  drawRoads(kind: string, lines: readonly [number, number][][]): void {
    this.routes.draw(kind, lines);
    this.areRoutesOld = true;
  }

  yardAt(id: number): [lon: number, lat: number] | null {
    return this.placeOf(this.yards.middleOf(id));
  }
  /** The middle of own land at a line, as soon as its ground is known. */
  landAt(id: string): [lon: number, lat: number] | null {
    return this.placeOf(this.lands.middleOf(id));
  }
  spotAt(id: string): [lon: number, lat: number] | null {
    return this.placeOf(this.spots.middleOf(id));
  }
  standAt(id: number): [lon: number, lat: number] | null {
    return this.placeOf(this.spots.placeOf(id) ?? this.yards.standOf(id));
  }
  isAtHome(id: number): boolean {
    return this.yards.isAtHome(id);
  }
  homeOf(id: number): [lon: number, lat: number] | null {
    const yard = this.yards.list.find((y) => y.vehicles.includes(id));
    return yard ? this.yardAt(yard.id) : null;
  }
  private placeOf(at: { x: number; z: number } | null): [lon: number, lat: number] | null {
    if (!at) return null;
    const { left, top, size } = this.frame;
    const [x, y] = [(left + at.x / size) / 2 ** tileZoom, (top + at.z / size) / 2 ** tileZoom];
    return [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
  }

  /** Only what stands in them. A yard at another place needs new land. */
  setYards(list: readonly YardOnLand[]): void {
    this.yards.list = list;
  }
  setLands(list: readonly LandOnMap[]): void {
    this.lands.list = list;
    this.isShadowOld = true;
  }

  show(vehicles: readonly OnLand[]): void {
    this.vehicles = vehicles;
  }

  /** The small car as the fleet knows it. While it stands, it is at the side of the road. */
  private get cars(): readonly OnLand[] {
    const own = this.ownCar;
    return own ? [{ id: carId, at: own.at, isMine: true, vehicle: () => ({ model: 'flea' }), trailer: () => null, look: own.look, car: own.car, stay: own.isDriving ? null : { spot: 'car', since: Infinity, left: Infinity } }] : [];
  }

  /** Puts the vehicles and the roads of the game on the land. */
  private showGame(now: number, seconds: number): void {
    const { base, camera, middle } = this;
    this.spots.park(this.vehicles.map(({ id, stay }) => ({ id, spot: stay?.spot ?? null })));
    if (this.fleet.show(this.share ? [...this.vehicles, ...this.cars] : [], { toLand: this.toLand, laneAt: (x, z, dx, dz, last) => this.traffic.laneAt(x, z, dx, dz, last), heightAt: this.heightAt, poseOf: (id, share, road) => (id === carId ? roadsideAt(road.x, road.z, (dx, dz) => this.traffic.laneAt(road.x, road.z, dx, dz, null), this.heightAt) : this.spots.poseOf(id, share, road)), base, camera: camera.position, lamps: lamps.value, seconds })) this.isShadowOld = true;
    this.yards.group.visible = this.land.visible;
    this.yards.step(camera.position, base, lamps.value);
    this.lands.group.visible = this.land.visible;
    if (this.lands.step(camera.position, base)) this.isShadowOld = true;
    this.spots.group.visible = this.land.visible;
    if (this.spots.step(camera.position, base)) this.isShadowOld = true;
    this.berths.group.visible = this.land.visible;
    if (this.berths.step(camera.position, base, performance.now() / 1000)) this.isShadowOld = true;
    const hasMoved = Math.hypot(middle.x - this.laid.x, middle.z - this.laid.z) > 1400;
    if ((this.areRoutesOld || hasMoved) && now - this.laid.at > 350) {
      this.areRoutesOld = false;
      this.laid = { at: now, ...middle };
      this.routes.lay(this.toLand, this.heightAt, base, middle, (x, z, dx, dz, last) => this.traffic.laneAt(x, z, dx, dz, last));
    }
    // The signs ask for their place again when the land under them has come or has another height.
    const height = Math.round((this.level ?? 0) * 2) + this.fars.size * 7919;
    if (height !== this.told.height && now - this.told.at > 60 && !this.map.isMoving()) {
      this.told = { height, at: now };
      this.map.fire('move');
    }
  }
  private told = { height: 0, at: 0 };

  /** Who sits in a train, a plane or a boat has a real sky, and a plane flies through its clouds. The map itself stays without any, so that one sees the land. */
  private showSky(): void {
    const { camera, seat } = this;
    const isPlane = seat?.kind === 'plane';
    // With a sky, the simple land comes after it, or far away one would see the sky below the horizon.
    this.plain.renderOrder = seat && this.lines.place ? -20 : -100;
    if (!seat || !this.lines.place) {
      if (this.heaven) this.heaven.group.visible = false;
      if (this.clouds) this.clouds.group.visible = false;
      if (this.skyFor) { this.isOver = false; this.skyFor = null; this.light(); } // that also gives the air its own colour again
      return;
    }
    if (!this.heaven) {
      this.heaven = new Heaven(this.isSmall);
      this.clouds = new Clouds(this.isSmall);
      this.scene.add(this.heaven.group, this.clouds.group);
      this.skyFor = null;
    }
    const [heaven, clouds] = [this.heaven, this.clouds!];
    const level = this.level ?? 0;
    const isOver = isPlane && isAbove(deckOf(this.sky), camera.position.y - level);
    if (isOver !== this.isOver || this.skyFor !== seat.kind) { this.isOver = isOver; this.skyFor = seat.kind; this.light(); }
    const at = { x: this.base.x + camera.position.x, z: this.base.z + camera.position.z };
    heaven.group.visible = true;
    heaven.move(camera.position, at.x, at.z, isCalm() ? 3 : performance.now() / 1000);
    heaven.resize(this.canvas.height, 1);
    clouds.group.visible = isPlane;
    // Far away, the land has the colour of the sky above it, or there would be a strip between both.
    const fog = this.scene.fog as Fog;
    fog.color.copy(heaven.colours.air);
    if (!isPlane) return;
    const mist = clouds.step(this.sky, camera.position, at, level, heaven.gone, heaven.colours);
    if (!mist) return;
    const { white, grey } = heaven.colours;
    fog.color.copy(grey).lerp(white, 0.55);
    fog.near += (4 - fog.near) * mist;
    fog.far += (320 - fog.far) * mist ** 0.35;
    heaven.hide(mist, fog.color);
  }
  private skyFor: string | null = null;

  /** Rain and snow are in a box around the camera. The higher it is, the larger the box, so that they always look the same. */
  private fall(seconds: number): void {
    const { camera, base, drift, showers } = this;
    const size = (this.isSitting ? 5 : camera.near) * 20 / boxFor;
    const here = new Vector3(base.x + camera.position.x, camera.position.y, base.z + camera.position.z);
    const moved = here.clone().sub(drift.last).divideScalar(size);
    drift.last.copy(here);
    // After a jump to another place, there is nothing to follow.
    if (moved.length() < 40) drift.sum.add(moved);
    const points = this.canvas.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    showers.update(new Vector3(0, drift.sum.y, 0), this.falls, new Vector3(drift.sum.x, 0, drift.sum.z), new Vector3(), isCalm() ? 0 : seconds, this.share, this.outdoors.sky, points * size);
    showers.group.position.copy(camera.position);
    showers.group.scale.setScalar(size);
  }

  /** Where a place on the land is on the screen, or null while one sees the flat map. */
  project(at: LngLatLike): Point | null {
    if (!this.share || this.level === null) return null;
    const { lng, lat } = LngLat.convert(at);
    const { x, z } = this.toLand([lng, lat]);
    this.aim(this.map.getZoom());
    const land = this.heightAt(x, z) ?? this.level;
    const place = new Vector3(x - this.base.x, this.level + (land - this.level) * this.share, z - this.base.z).project(this.camera);
    if (place.z > 1) return new Point(-9999, -9999);
    const { clientWidth, clientHeight } = this.map.getCanvas();
    return new Point(((place.x + 1) / 2) * clientWidth, ((1 - place.y) / 2) * clientHeight);
  }

  /** How many times quicker than in real life the vehicles are. */
  set quick(times: number) { this.traffic.quick = times; }

  private bright = 1;
  private lean = { x: 0, z: 0 };
  private from = new Vector3(0, 1, 0);
  private isShadowOld = true;

  private loop(now: number): void {
    this.request = requestAnimationFrame(this.loop);
    if (now - this.last < this.rest) return;
    const seconds = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const zoom = this.map.getZoom();
    // Nobody looks at a map that is behind another page.
    if (this.map.getContainer().checkVisibility?.({ visibilityProperty: true }) === false) return;
    const share = this.share = this.isOn ? (this.isSitting ? 1 : Math.max(0, Math.min(1, (zoom - begins) / (whole - begins)))) : 0;
    this.canvas.style.opacity = String(share);
    // Only see-through and never hidden, because a hidden map does not feel the mouse.
    this.map.getCanvas().style.opacity = share >= 1 ? '0' : '';
    if (!share && !(this.isOn && zoom > begins - 0.5)) return;
    const start = performance.now();
    // New land comes in small portions, so that nobody sees a jerk.
    if (this.come.length && now - this.taken > 14) { this.taken = now; this.take(this.come.shift()!); }
    // The seat goes with its carrier, so the carrier comes first.
    if (this.seat) {
      if (Math.hypot(this.middle.x - this.base.x, this.middle.z - this.base.z) > 9000) this.settle();
      this.showLines(seconds);
    }
    this.look(zoom);
    this.traffic.own.visible = this.hasGuest;
    this.traffic.step(seconds, this.middle, Math.min(2600, this.reach), this.heightAt, this.base, (gate) => this.trains.isClosed(gate));
    if (this.moving.visible && !this.seat) this.showLines(seconds);
    if (this.moving.visible) this.trains.step(seconds, this.traffic.quick, this.middle, Math.min(3800, this.reach), this.heightAt, this.base, this.vehicles.flatMap((v) => { const at = v.at(0); return at ? [this.toLand(at)] : []; }));
    this.planes.step(seconds, this.traffic.quick, this.middle, this.horizon * 0.6, this.heightAt, this.base, this.bright, this.lean, this.camera.position);
    this.showGame(now, seconds);
    this.fall(seconds);
    this.showSky();
    // It is drawn a little before one sees it, so that the land goes to the graphics card bit by bit and not all at once.
    under(this.outdoors, () => this.renderer.render(this.scene, this.camera));
    this.times.push(performance.now() - start);
    if (this.times.length < 30) return;
    const { render } = this.renderer.info;
    const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
    this.onNumbers({ blocks: this.blocks.size, waiting: this.orders.size, triangles: render.triangles, calls: render.calls, perPicture: average(this.times), perBlock: average(this.made) });
    this.times = [];
  }

  private showLines(seconds: number): void {
    this.trains.own = this.lines.show(this.ownTrains, { toLand: this.toLand, heightAt: this.heightAt, deckAt: (x, z) => this.trains.deckAt(x, z), base: this.base, middle: this.middle, unknown: this.seat && performance.now() - this.satDown > seatAfter ? this.level ?? 0 : null, high: this.camera.position.y - (this.level ?? 0), eye: this.camera.position, lamps: lamps.value, berthAt: (id) => this.berths.siteOf(id), seconds });
  }

  private seat: Seat | null = null;
  /** On which side of it one stands. It is chosen once, so that nobody is carried around the train. */
  private side: 1 | -1 | null = null;
  private satDown = 0;
  private areCranesKnown = false;
  /** Rides along on an own train, plane or boat, until it gets null. The map itself has to be near it, so that its land comes. */
  sit(seat: Seat | null): void {
    if (seat?.id !== this.seat?.id || seat?.kind !== this.seat?.kind) [this.side, this.satDown, this.areCranesKnown] = [null, performance.now(), false];
    this.seat = seat;
    this.lines.ridden = seat && `${seat.kind} ${seat.id}`;
  }
  /** Whether one already sees what the seat shows. Before that, its land is still on its way. */
  get isSitting(): boolean { return this.seat !== null && this.lines.place !== null; }

  /** The camera of somebody who rides along. */
  private aimFromSeat(seat: Seat, place: Matrix4, high: number): { eye: Vector3; far: number; high: number; bearing: number } {
    const { camera, base } = this;
    // The land can hear of the cranes a little later. Whoever has turned the view already stays where they are.
    if (this.side === null || (!this.areCranesKnown && seat.turn === 0 && performance.now() - this.satDown < 15_000)) {
      const spot = new Vector3().setFromMatrixPosition(place);
      const cranes = this.berths.nearest(spot.x + base.x, spot.z + base.z, 320);
      this.areCranesKnown = cranes !== null;
      this.side = freeSide(seat, place, cranes && { x: cranes.x - base.x, z: cranes.z - base.z });
    }
    const { eye, towards, fov, near } = viewFrom(seat, place, this.lines.lift, (x, z) => this.heightAt(x + base.x, z + base.z), this.side);
    camera.fov = fov;
    camera.near = near;
    camera.far = 70_000;
    camera.position.copy(eye);
    if (seat.place === 'inside') camera.up.set(0, 1, 0).transformDirection(place);
    else camera.up.set(0, 1, 0);
    camera.lookAt(eye.clone().add(towards));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // The land is ordered around a place ahead of the eyes, and from high up it is further away.
    const ground = this.heightAt(eye.x + base.x, eye.z + base.z) ?? this.level ?? eye.y;
    const over = Math.max(0, eye.y - ground);
    const far = 620 + over * 1.3;
    const flat = new Vector3(towards.x, 0, towards.z).normalize().multiplyScalar(far * 0.8);
    this.middle = { x: eye.x + base.x + flat.x, z: eye.z + base.z + flat.z };
    this.level = this.heightAt(this.middle.x, this.middle.z) ?? ground;
    this.lean = { x: 0, z: 0 };
    return { eye: new Vector3(this.middle.x - base.x, this.level, this.middle.z - base.z), far, high, bearing: Math.atan2(towards.x, -towards.z) };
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

  private lowest = 0;
  private share = 0;
  get isSeen(): boolean { return this.share > 0.5; }
  private taken = 0;
  private lastPlace = { x: 0, z: 0, zoom: 0, bearing: 0, at: 0 };
  /** When the camera has moved quickly for the last time. */
  private moved = 0;
  private ordered = 0;
  private middle = { x: 0, z: 0 };
  private reach = 3000;
  private horizon = 14_000;

  /** Puts the camera where that of the map is. The signs need it before the next picture, so it is quick when nothing has changed. */
  private aim(zoom: number): { eye: Vector3; far: number; high: number; bearing: number } {
    const { map, camera, frame } = this;
    const { clientWidth: wide, clientHeight: high } = map.getCanvas();
    if (this.canvas.clientWidth !== wide || this.canvas.clientHeight !== high || camera.aspect !== wide / high) {
      this.renderer.setSize(wide, high, false);
      camera.aspect = wide / high;
    }
    if (this.seat && this.lines.place) return this.aimFromSeat(this.seat, this.lines.place, high);
    const centre = map.getCenter();
    const [tx, tz] = tileOf([centre.lng, centre.lat]);
    this.middle = { x: (tx - frame.left) * frame.size, z: (tz - frame.top) * frame.size };
    const perPixel = (frame.size * 2 ** tileZoom) / (512 * 2 ** zoom);
    const fov = (map as unknown as { getVerticalFieldOfView?: () => number }).getVerticalFieldOfView?.() ?? 36.87;
    const far = (high / 2 / Math.tan((fov * Math.PI) / 360)) * perPixel;
    const [pitch, bearing] = [(map.getPitch() * Math.PI) / 180, (map.getBearing() * Math.PI) / 180];
    const [dx, dz] = [Math.sin(bearing), -Math.cos(bearing)];
    this.lean = { x: -dx * Math.tan(pitch), z: -dz * Math.tan(pitch) };
    camera.fov = fov;
    camera.near = Math.max(0.6, far * 0.05);
    camera.far = far * 5 + 70_000;
    // The land stands still, and the camera moves. Only after many kilometres, everything is counted from a new place.
    if (Math.hypot(this.middle.x - this.base.x, this.middle.z - this.base.z) > 9000) this.settle();
    const ground = this.heightAt(this.middle.x, this.middle.z);
    if (ground !== null) this.level = this.level === null || Math.abs(ground - this.level) > 400 ? ground : this.level + (ground - this.level) * 0.08;
    const eye = new Vector3(this.middle.x - this.base.x, this.level ?? 0, this.middle.z - this.base.z);
    camera.position.set(eye.x - dx * Math.sin(pitch) * far, eye.y + Math.cos(pitch) * far, eye.z - dz * Math.sin(pitch) * far);
    camera.up.set(dx * Math.cos(pitch), Math.sin(pitch), dz * Math.cos(pitch));
    camera.lookAt(eye);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // As deep as the lowest land around, or from a mountain it would seem to be much nearer than the valley.
    return { eye, far, high, bearing };
  }

  /** Orders the land that the camera sees, and lights it. */
  private look(zoom: number): void {
    const { eye, far, high, bearing } = this.aim(zoom);
    this.plain.position.set(eye.x, Math.min(this.lowest, eye.y) - 10, eye.z);
    this.reach = Math.max(1700, Math.min(this.isSmall ? 4200 : 7000, far * 2.6));
    // So far away, there is land as simple tiles.
    this.horizon = Math.max(14_000, Math.min(this.isSmall ? 34_000 : 62_000, far * 1.9));
    const fog = this.scene.fog as Fog;
    const clear = 1 - 0.8 * this.mist;
    [fog.near, fog.far] = [far * (1 - 0.5 * this.mist) + this.horizon * 0.3 * clear * clear, far + this.horizon * 0.95 * clear];
    // Whoever follows a truck moves all the time, but slowly, and wants to see everything. Only a quick movement has to wait for the fine pictures.
    const before = this.lastPlace;
    const passed = Math.max(0.004, (this.last - before.at) / 1000);
    const pace = Math.hypot(this.middle.x - before.x, this.middle.z - before.z) / far / passed;
    if (pace > 0.55 || Math.abs(zoom - before.zoom) / passed > 0.15 || Math.abs(bearing - before.bearing) / passed > 0.6) this.moved = this.last;
    this.lastPlace = { ...this.middle, zoom, bearing, at: this.last };
    if (this.last - this.ordered > 90) { this.ordered = this.last; this.order(far, high); }
    this.shade(eye, far);
    this.routes.lower(far);
  }

  /** Counts everything from the middle of the view. */
  private settle(): void {
    this.base = { x: Math.round(this.middle.x), z: Math.round(this.middle.z) };
    for (const { group, x, z } of this.blocks.values()) group.position.set(x - this.base.x, 0, z - this.base.z);
    for (const { mesh, x, y } of this.fars.values()) mesh.position.set((x - this.frame.left) * this.frame.size - this.base.x, 0, (y - this.frame.top) * this.frame.size - this.base.z);
    this.shadowAt = null;
    this.areRoutesOld = true;
  }

  /** The shadows stay as they are until one has gone on for a while. Then they move by whole points of their picture, so that nobody sees it. */
  private shade(eye: Vector3, far: number): void {
    const wide = 2 ** (Math.ceil(Math.log2(Math.max(110, far * 1.15)) * 2) / 2);
    const hasMoved = !this.shadowAt || wide !== this.shadowWide || this.shadowAt.distanceTo(eye) > wide * 0.14;
    if (!hasMoved && !(this.isShadowOld && this.last - this.shadowDrawn > 160)) return;
    const { sun, from } = this;
    if (hasMoved) {
      const right = new Vector3(0, 1, 0).cross(from).normalize();
      const up = new Vector3().crossVectors(from, right);
      const point = (2 * wide * 1.16) / sun.shadow.mapSize.x;
      const [a, b] = [Math.round(eye.dot(right) / point) * point, Math.round(eye.dot(up) / point) * point];
      const place = right.multiplyScalar(a).add(up.multiplyScalar(b)).addScaledVector(from, eye.dot(from));
      sun.target.position.copy(place);
      sun.position.copy(place).addScaledVector(from, 5000);
      sun.target.updateMatrixWorld();
      const { camera: view } = sun.shadow;
      [view.left, view.right, view.top, view.bottom, view.near, view.far] = [-wide * 1.16, wide * 1.16, wide * 1.16, -wide * 1.16, 10, 10_000];
      view.updateProjectionMatrix();
      this.shadowAt = eye.clone();
      this.shadowWide = wide;
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.isShadowOld = false;
    this.shadowDrawn = this.last;
  }
  private shadowAt: Vector3 | null = null;
  private shadowWide = 0;
  private shadowDrawn = 0;

  /** Orders the simple tiles for the distance, and makes holes in them where the land is there in all details. */
  private orderFar(high: number): void {
    const { frame: { size, left, top }, camera, middle, horizon } = this;
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const eye = new Vector3(middle.x - this.base.x, this.level ?? 0, middle.z - this.base.z);
    const sphere = new Sphere(new Vector3(), size * 0.8);
    const [a, b, n] = [Math.floor(middle.x / size), Math.floor(middle.z / size), Math.ceil(horizon / size)];
    const wanted: { x: number; y: number; away: number }[] = [];
    for (let i = a - n; i <= a + n; i++) for (let k = b - n; k <= b + n; k++) {
      sphere.center.set((i + 0.5) * size - this.base.x, eye.y, (k + 0.5) * size - this.base.z);
      if (sphere.center.distanceTo(eye) > horizon + size * 0.7 || !frustum.intersectsSphere(sphere)) continue;
      wanted.push({ x: i + left, y: k + top, away: sphere.center.distanceTo(camera.position) });
    }
    wanted.sort((p, q) => p.away - q.away);
    const now = performance.now();
    const perMetre = high / 2 / Math.tan((camera.fov * Math.PI) / 360);
    // The fine pictures of the distance have to wait for the land right in front of the eyes.
    const isCalm = this.last - this.moved > 240 && (this.gaps.missing === 0 || !this.land.visible);
    for (const { x, y, away } of wanted) {
      const key = `far ${x} ${y}`;
      const shown = this.fars.get(key);
      if (shown) shown.used = now;
      const sharp = (size * perMetre) / Math.max(1500, away - size * 0.6);
      // While the camera moves, a simple picture comes at once, and the fine one with every roof when it stands still.
      const pixels = !shown && !isCalm ? 512 : sharp > 480 && !this.isSmall ? 2048 : sharp > 230 ? 1024 : 512;
      if (this.rests(key, now) || this.orders.size >= this.workers.length * 2) continue;
      if (!shown || (isCalm && pixels > shown.pixels)) this.tell({ do: 'far', key, x, y, pixels });
    }
    const most = this.isSmall ? 60 : 190;
    if (this.fars.size > most) for (const old of [...this.fars.values()].filter((f) => f.used < now).sort((p, q) => p.used - q.used).slice(0, Math.min(5, this.fars.size - most))) this.forgetFar(old);
  }

  private showFar({ key, x, y, far: { heights, picture }, pixels }: Extract<Answer, { did: 'far' }>): void {
    const { size, left, top } = this.frame;
    const old = this.fars.get(key);
    if (old) {
      this.dress(old.mesh.material, picture);
      old.pixels = pixels;
      return;
    }
    const holes = new DataTexture(new Uint8Array(perTile * perTile), perTile, perTile, RedFormat);
    holes.minFilter = holes.magFilter = NearestFilter;
    holes.unpackAlignment = 1;
    holes.needsUpdate = true;
    const material = groundSkin('far', (shader) => {
      shader.uniforms.uHoles = { value: holes };
      shader.uniforms.uOpen = this.open;
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uHoles;\nuniform float uOpen;').replace('#include <map_fragment>', 'if (uOpen > 0.5 && texture2D(uHoles, vMapUv).r > 0.5) discard;\n#include <map_fragment>');
    });
    const mesh = new Mesh(gridOf(heights, farCells, size), material);
    mesh.position.set((x - left) * size - this.base.x, 0, (y - top) * size - this.base.z);
    this.dress(material, picture);
    const shown: ShownFar = { key, x, y, mesh, heights, holes, pixels, used: performance.now() };
    this.fars.set(key, shown);
    this.areRoutesOld = true;
    this.farLand.add(mesh);
    for (const block of this.blocks.values()) this.punch(block, true);
  }

  private forgetFar({ key, mesh, holes }: ShownFar): void {
    this.fars.delete(key);
    mesh.removeFromParent();
    (mesh.material.map?.image as ImageBitmap | undefined)?.close();
    mesh.material.map?.dispose();
    mesh.material.dispose();
    mesh.geometry.dispose();
    holes.dispose();
  }

  /** Opens or closes the place of a block in the tile for the distance. */
  private punch({ key }: { key: string }, isOpen: boolean): void {
    const [column, row] = key.split(' ').map(Number) as [number, number];
    const [x, y] = [Math.floor(column / perTile), Math.floor(row / perTile)];
    const far = this.fars.get(`far ${x + this.frame.left} ${y + this.frame.top}`);
    if (!far) return;
    const at = (row - y * perTile) * perTile + column - x * perTile;
    const data = far.holes.image.data as Uint8Array;
    if (data[at] === (isOpen ? 255 : 0)) return;
    data[at] = isOpen ? 255 : 0;
    far.holes.needsUpdate = true;
  }

  /** How many pieces of land the camera sees now, and how many of them are not there yet. */
  gaps = { missing: 1, seen: 0 };

  private order(far: number, high: number): void {
    this.orderFar(high);
    // Single houses are worth it only from here on.
    this.land.visible = this.moving.visible = far < 11_500;
    // Without the single blocks, there may be no holes for them, or the ground would be missing.
    this.open.value = this.land.visible ? 1 : 0;
    if (far > 10_800) {
      this.gaps = { missing: 0, seen: 0 };
      return void (far > 13_000 && this.closeAll());
    }
    const { frame, camera, middle, reach } = this;
    const size = frame.size / perTile;
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const [a, b, n] = [Math.floor(middle.x / size), Math.floor(middle.z / size), Math.ceil((reach + far * 0.6) / size)];
    const wanted: { key: string; column: number; row: number; away: number; isSeen: boolean }[] = [];
    const sphere = new Sphere(new Vector3(), size * 0.85);
    const eye = new Vector3(middle.x - this.base.x, this.level ?? 0, middle.z - this.base.z);
    for (let i = a - n; i <= a + n; i++) for (let k = b - n; k <= b + n; k++) {
      sphere.center.set((i + 0.5) * size - this.base.x, eye.y, (k + 0.5) * size - this.base.z);
      const [away, beside] = [sphere.center.distanceTo(camera.position), sphere.center.distanceTo(eye)];
      if (beside > reach + size) continue;
      const isSeen = frustum.intersectsSphere(sphere);
      if (isSeen || beside < size * 1.6) wanted.push({ key: `${i} ${k}`, column: i, row: k, away, isSeen });
    }
    wanted.sort((p, q) => p.away - q.away);
    const seen = wanted.filter((w) => w.isSeen);
    this.gaps = { missing: seen.filter((w) => !this.blocks.has(w.key) && !this.empty.has(w.key)).length, seen: seen.length };
    const now = performance.now();
    const keep = new Set<string>();
    // While the camera moves, only land comes that is missing. Everything finer waits until it stands still.
    const isCalm = this.last - this.moved > 240;
    let finest = 0;
    // Whoever has just sat down needs the land around at once.
    const most = isCalm || (this.seat && this.gaps.missing > 0) ? this.workers.length * 3 : 2;
    const perMetre = high / 2 / Math.tan((camera.fov * Math.PI) / 360);
    for (const { key, column, row, away } of wanted) {
      keep.add(key);
      const shown = this.blocks.get(key);
      const isNear = away < (shown ? 2100 : 4200);
      // So many points that one on the ground is about one on the screen
      const sharp = (size * perMetre * Math.min(1.5, devicePixelRatio)) / Math.max(150, away - size * 0.5);
      // The very finest picture is large, so only the few blocks right in front of the camera get it.
      const pixels = sharp > 3600 && !this.isSmall && finest++ < 3 ? 4096 : sharp > 1600 && !this.isSmall ? 2048 : sharp > 620 ? 1024 : sharp > 250 ? 512 : 256;
      if (shown) {
        shown.used = now;
        for (const { mesh, count } of shown.trees) mesh.count = away < 2600 ? count : away < 4500 ? Math.ceil(count * 0.6) : Math.ceil(count * 0.35);
        shown.ground.castShadow = false;
        shown.houses.castShadow = away < far + 2200;
      }
      if (this.rests(key, now) || this.orders.size >= most) continue;
      const x = Math.floor(column / perTile);
      const y = Math.floor(row / perTile);
      const place = { key, x: x + frame.left, y: y + frame.top, column: column - x * perTile, row: row - y * perTile, pixels };
      if (!shown || (isCalm && isNear && !shown.isNear)) this.tell({ do: 'block', ...place, isNear });
      else if (isCalm && pixels > shown.pixels && (pixels < 2048 || this.orders.size < 2)) this.tell({ do: 'paint', ...place });
    }
    this.orderAhead(keep, frustum, size, n, most);
    this.lowest = [...keep].reduce((low, key) => Math.min(low, this.blocks.get(key)?.low ?? Infinity), Infinity);
    if (this.lowest === Infinity) this.lowest = this.level ?? 0;
    // Old land goes when there is too much of it.
    const room = this.isSmall ? 60 : 150;
    if (this.blocks.size > room) for (const shown of [...this.blocks.values()].filter((s) => !keep.has(s.key)).sort((p, q) => p.used - q.used).slice(0, Math.min(4, this.blocks.size - room))) this.forget(shown);
  }

  /**
   * Somebody who rides along is somewhere else in some seconds, and the way is known. What one sees then is made when nothing else is missing.
   * `keep` gets these blocks, so that they stay.
   */
  private orderAhead(keep: Set<string>, frustum: Frustum, size: number, n: number, most: number): void {
    if (!this.seat || this.gaps.missing > 0) return;
    const { frame, base, middle, level, reach } = this;
    const steps = stepsAhead(this.seat, this.ownTrains, this.toLand, soon);
    const sphere = new Sphere(new Vector3(), size * 0.85);
    const next: { column: number; row: number; key: string }[] = [];
    const known = new Set(keep);
    for (const { x, z } of steps) {
      const [a, b] = [Math.floor((middle.x + x) / size), Math.floor((middle.z + z) / size)];
      const found: { column: number; row: number; key: string; away: number }[] = [];
      for (let i = a - n; i <= a + n; i++) for (let k = b - n; k <= b + n; k++) {
        const key = `${i} ${k}`;
        if (known.has(key)) continue;
        // It looks in the same direction as now, only from somewhere else.
        sphere.center.set((i + 0.5) * size - base.x - x, level ?? 0, (k + 0.5) * size - base.z - z);
        const away = Math.hypot((i + 0.5) * size - middle.x - x, (k + 0.5) * size - middle.z - z);
        if (away > reach + size || !frustum.intersectsSphere(sphere)) continue;
        known.add(key);
        found.push({ column: i, row: k, key, away });
      }
      next.push(...found.sort((p, q) => p.away - q.away));
    }
    for (const { column, row, key } of next.slice(0, mostAhead)) {
      keep.add(key);
      if (this.blocks.has(key) || this.rests(key, performance.now()) || this.orders.size >= most) continue;
      const [x, y] = [Math.floor(column / perTile), Math.floor(row / perTile)];
      this.tell({ do: 'block', key, x: x + frame.left, y: y + frame.top, column: column - x * perTile, row: row - y * perTile, pixels: 256, isNear: false });
    }
    // A tile takes longest when nobody has planned it yet, so that comes even earlier.
    if (this.orders.size) return;
    for (const { x, z } of stepsAhead(this.seat, this.ownTrains, this.toLand, later)) {
      const [i, k] = [Math.floor((middle.x + x) / frame.size), Math.floor((middle.z + z) / frame.size)];
      const key = `plan ${i} ${k}`;
      if (this.planned.has(key)) continue;
      this.planned.add(key);
      return this.tell({ do: 'plan', key, x: i + frame.left, y: k + frame.top });
    }
  }
  private planned = new Set<string>();
  /** Plans the tiles around some places. It goes on while nobody sees the map. */
  prepare(at: readonly (readonly [lon: number, lat: number])[]): void {
    const { size, left, top } = this.frame;
    for (const { x, z } of at.map(this.toLand)) for (const dx of [-2400, 2400]) for (const dz of [-2400, 2400]) {
      const [i, k] = [Math.floor((x + dx) / size), Math.floor((z + dz) / size)];
      const key = `plan ${i} ${k}`;
      if (this.planned.has(key)) continue;
      this.planned.add(key);
      this.tell({ do: 'plan', key, x: i + left, y: k + top });
    }
  }

  /** From far away, the simple tiles are enough, and the blocks can go. */
  private closeAll(): void {
    for (const shown of [...this.blocks.values()].slice(0, 6)) this.forget(shown);
  }

  /** There is nothing to ask for: it does not exist, somebody makes it already, or it has just failed. */
  private rests(key: string, now: number): boolean { return this.empty.has(key) || this.orders.has(key) || now - (this.failed.get(key) ?? -Infinity) < asksAgain; }

  private tell(order: Exclude<Order, { do: 'begin' | 'spots' }>): void {
    this.orders.set(order.key, performance.now());
    // A tile always goes to the same worker, which already knows it.
    this.workers.tell(order.x + (order.y % 2), order);
  }

  private take(answer: Answer): void {
    if (answer.did === 'tile') {
      const { frame } = this;
      this.traffic.add(`${answer.x} ${answer.y}`, (answer.x - frame.left) * frame.size, (answer.y - frame.top) * frame.size, answer.lanes);
      this.areRoutesOld = true;
      this.trains.add((answer.x - frame.left) * frame.size, (answer.y - frame.top) * frame.size, `${answer.x} ${answer.y}`, answer.tracks, answer.gates);
const sites = answer.sites.map((y) => ({ ...y, x: y.x + (answer.x - frame.left) * frame.size, z: y.z + (answer.y - frame.top) * frame.size }));
      this.yards.add(sites);
      this.lands.add(sites);
      this.spots.add(sites);
      this.berths.add(sites);
      if (sites.length) yardsPlaced(this.map);
      return this.name(answer);
    }
    if (answer.did === 'far') {
      this.orders.delete(answer.key);
      this.showFar(answer);
      return this.name(answer);
    }
    this.orders.delete(answer.key);
    if (answer.did === 'planned') return;
    if (answer.did === 'nothing') return void this.empty.add(answer.key);
    if (answer.did === 'failed') return void this.failed.set(answer.key, performance.now());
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
    this.place(key, answer.block, picture, pixels, answer.isNear);
    this.isShadowOld = true;
  }

  private named = new Set<string>();
  /** Tells the page the names in a tile, once. */
  private name({ x, y, places }: { x: number; y: number; places: Place[] }): void {
    const { size } = this.frame;
    if (this.named.has(`${x} ${y}`)) return;
    this.named.add(`${x} ${y}`);
    const all = 2 ** tileZoom;
    this.onPlaces(places.filter((p) => p.x >= 0 && p.z >= 0 && p.x < size && p.z < size).map((place) => {
      const [px, py] = [x + place.x / size, y + place.z / size];
      return { place, at: [(px / all) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / all))) * 180) / Math.PI] };
    }));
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

  private place(key: string, block: Block, picture: ImageBitmap, pixels: number, isNear: boolean): void {
    const [column, row] = key.split(' ').map(Number) as [number, number];
    const { heights, solid, trees } = block;
    const size = this.frame.size / perTile;
    const [x, z] = [column * size, row * size];
    const group = new Group();
    group.position.set(x - this.base.x, 0, z - this.base.z);

    const shape = gridOf(heights, cells, size);
    const ground = new Mesh(shape, groundSkin('near'));
    // Its picture has holes where a road goes down into a tunnel.
    ground.material.alphaTest = 0.5;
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

    const shown: Shown = { key, x, z, block, group, ground, houses, trees: [], pixels, isNear, low: heights.reduce((a, b) => Math.min(a, b), Infinity), used: performance.now() };
    for (const kind of ['fir', 'leafy'] as const) {
      const { places, tones } = trees[kind];
      const count = tones.length / 3;
      if (!count) continue;
      const mesh = new InstancedMesh(this.shapes[kind], this.skins.trees, 1);
      mesh.instanceMatrix = new InstancedBufferAttribute(places, 16);
      mesh.instanceColor = new InstancedBufferAttribute(tones, 3);
      mesh.count = count;
      mesh.castShadow = true;
      // All trees of a block are in it, so nobody has to go over each of them.
      mesh.boundingSphere = new Sphere(new Vector3(size / 2, (heights[0]! + heights.at(-1)!) / 2, size / 2), size);
      group.add(mesh);
      shown.trees.push({ mesh, count });
    }
    this.blocks.set(key, shown);
    this.land.add(group);
    this.punch(shown, true);
  }

  private forget({ key, group, ground, houses, trees }: Shown): void {
    this.punch({ key }, false);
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
    if (shown) return heightIn(shown.block.heights, x / size - a, z / size - b);
    const { left, top, size: tile } = this.frame;
    const far = this.fars.get(`far ${Math.floor(x / tile) + left} ${Math.floor(z / tile) + top}`);
    return far ? heightIn(far.heights, x / tile - Math.floor(x / tile), z / tile - Math.floor(z / tile), farCells) : null;
  };

  dispose(): void {
    cancelAnimationFrame(this.request);
    this.heaven?.dispose();
    this.clouds?.dispose();
    this.workers.dispose();
    for (const shown of [...this.blocks.values()]) this.forget(shown);
    for (const far of [...this.fars.values()]) this.forgetFar(far);
    this.fleet.dispose();
    this.lines.dispose();
    this.yards.dispose();
    this.lands.dispose();
    this.spots.dispose();
    this.showers.dispose();
    this.routes.dispose();
    this.renderer.dispose();
    // The browser gives a page only some of them, and does not know when nobody needs one any more.
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
