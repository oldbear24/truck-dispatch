import { AmbientLight, Color, DirectionalLight, Fog, HemisphereLight, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { RoutePoint } from '../../api';
import type { Vehicle } from '../../garage/catalogue/vehicles';
import { createReflections } from '../../garage/view/Stage';
import { sharpness } from '../../yard/device';
import { idle } from '../../yard/idle';
import { hourOf } from '../../yard/light';
import { lightFor, type Outside, weatherOf } from '../../yard/outside';
import { createSky } from '../../yard/scene/sky';
import { between, type Eye, placeOf, poseFor, poseInTunnel, type View } from '../camera';
import { coloursFor } from '../looks';
import { createPath, type Path, placeAt, realAt, speedAt, spotAt } from '../path';
import { type GameCity, landmarksOf, rowsAt, type Sign, stagesOf, type Stage } from '../signs';
import { carsAt, isBetween } from '../traffic';
import { Crowd, Glow, type Origin } from './batches';
import { Materials } from './materials';
import type { Person } from './driver';
import { Scenery, sight } from './scenery';
import { createShape } from './shapes';
import { lampColours, Truck } from './truck';

/** What stands beside the picture in words. */
export interface Status { kmh: number; ref?: string; next: Sign['rows']; kmLeft: number }

export interface Options {
  route: readonly RoutePoint[];
  /** The driving time that the truck has behind it, in milliseconds of the game. While it stands, it does not grow. */
  driven: () => number;
  /** The time in the game in milliseconds. */
  gameTime: () => number;
  vehicle: Vehicle;
  trailer: Vehicle | null;
  /** Who sits at the wheel. Null for nobody. */
  driver: Person | null;
  cities: readonly GameCity[];
  /** The addresses of the map and of the heights. */
  map: string;
  heights: string;
  outside?: Outside;
  view: View;
  /** One picture from time to time, instead of a film. */
  isCalm: boolean;
  onStatus: (status: Status) => void;
  onLost: () => void;
}

/** Milliseconds: the most that a start may take, one swing of the camera, and the pause between two pictures without movement. */
const [longestStart, swing, pause] = [9000, 1400, 8000];
/** More pictures per second only cost power. */
const shortest = 1000 / 62;
/** A device that needs longer for a picture gets a simpler one. */
const tooLong = 36;

/** A truck on its way in 3D. */
export class RideScene {
  private renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  private scene = new Scene();
  private camera = new PerspectiveCamera(40, 1, 0.9, 3400);
  private sun = new DirectionalLight();
  private soft = new HemisphereLight();
  private room = new AmbientLight('#c4cfdc');
  private sky = createSky();
  private fog = new Fog('#000');
  private materials = new Materials();
  private path: Path;
  private stages: Stage[];
  private truck: Truck;
  private scenery: Scenery;
  private cars: Crowd;
  private carLights: Glow;
  private level: 'full' | 'light' = 'full';
  private size = { width: 1, height: 1 };
  private view: View;
  /** The view before the last change, and when it changed. */
  private old: { view: View; since: number } | null = null;
  private pending = 0;
  private timer = 0;
  private last = 0;
  private lastLook = -Infinity;
  private times: number[] = [];
  private isGone = false;

  static async open(host: HTMLElement, options: Options, isGone: () => boolean): Promise<RideScene | null> {
    const ride = new RideScene(options, host.clientWidth < 700 ? sight.small : sight.large);
    try {
      ride.renderer.domElement.addEventListener('webglcontextlost', options.onLost);
      ride.resize(host.clientWidth, host.clientHeight);
      await document.fonts.load('640 20px "Sofia Sans Semi Condensed Variable"', 'Úž').catch(() => {});
      const start = performance.now();
      while (!ride.prepare() && performance.now() - start < longestStart && !isGone()) await new Promise((done) => setTimeout(done, 40));
      await idle(200);
      if (!isGone()) await ride.renderer.compileAsync(ride.scene, ride.camera);
    } catch (e) {
      ride.dispose();
      throw e;
    }
    if (isGone()) {
      ride.dispose();
      return null;
    }
    host.append(ride.renderer.domElement);
    ride.go();
    return ride;
  }

  private constructor(private options: Options, reach: number) {
    const { route, cities, vehicle, trailer, driver, map, heights, outside, view } = options;
    this.view = view;
    this.path = createPath(route);
    this.stages = stagesOf(this.path, cities);
    this.truck = new Truck(vehicle, trailer, driver);
    const { renderer, scene, sun, materials } = this;
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    this.scenery = new Scenery(this.path, this.stages, landmarksOf(this.path, cities), map, heights, materials, outside?.season, reach, lampColours.head);
    this.cars = new Crowd(createShape('car', true, false), materials.things, coloursFor('car'));
    this.carLights = new Glow(materials.halo, 40);

    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(1024);
    sun.shadow.normalBias = 0.04;
    sun.shadow.bias = -0.0006;
    Object.assign(sun.shadow.camera, { left: -15, right: 15, bottom: -15, top: 15, near: 1, far: 90 });
    scene.fog = this.fog;
    scene.environment = createReflections(renderer);
    this.sky.mesh.renderOrder = -20;
    scene.add(this.sky.mesh, sun, sun.target, this.soft, this.room, this.scenery.group, this.truck.group, this.cars.mesh, this.carLights.mesh);
  }

  private get at(): number {
    return placeAt(this.path, this.options.driven());
  }

  /** Loads the land around the truck before the first picture. */
  private prepare(): boolean {
    const at = this.at;
    const spot = spotAt(this.path, at);
    const isReady = this.scenery.order(at, spot);
    if (isReady) this.place(performance.now(), true);
    return isReady;
  }

  resize(width: number, height: number): void {
    this.size = { width: Math.max(1, width), height: Math.max(1, height) };
    this.renderer.setPixelRatio(sharpness(this.size, devicePixelRatio, this.level));
    this.renderer.setSize(this.size.width, this.size.height);
    if (this.options.isCalm && this.last) this.draw(performance.now());
  }

  setView(view: View): void {
    if (view === this.view) return;
    this.old = this.options.isCalm ? null : { view: this.view, since: performance.now() };
    this.view = view;
    if (this.options.isCalm) this.draw(performance.now());
  }

  private go(): void {
    if (!this.options.isCalm) {
      this.pending = requestAnimationFrame(this.step);
      return;
    }
    const next = () => {
      this.draw(performance.now());
      this.timer = window.setTimeout(next, pause);
    };
    next();
  }

  private step = (now: number) => {
    this.pending = requestAnimationFrame(this.step);
    if (now - this.last < shortest - 4) return;
    this.watch(now - this.last);
    this.draw(now);
  };

  /** Makes the picture simpler when the device is too slow for it. */
  private watch(took: number): void {
    if (this.level === 'light' || took > 250) return;
    this.times.push(took);
    if (this.times.length < 90) return;
    const middle = this.times.sort((a, b) => a - b)[45]!;
    this.times = [];
    if (middle < tooLong) return;
    this.level = 'light';
    this.scenery.reach = sight.slow;
    this.renderer.shadowMap.enabled = false;
    this.sun.castShadow = false;
    this.resize(this.size.width, this.size.height);
  }

  private draw(now: number): void {
    // After a pause, such as in a page in the background, the land is somewhere else, and nobody sees a jerk.
    const wasAway = now - this.last > 300;
    this.last = now;
    this.place(now, this.options.isCalm || wasAway);
    this.renderer.render(this.scene, this.camera);
  }

  /** Puts everything where it is now. */
  private place(now: number, isAll: boolean): void {
    const { path, scenery, truck, camera, size, options } = this;
    const at = this.at;
    const origin = { ...spotAt(path, at), y: scenery.heightAt(at) };
    truck.put(path, at, origin, scenery.heightAt, now / 1000);

    const aspect = size.width / size.height;
    const pose = poseFor(this.view, aspect);
    const t = this.old ? (now - this.old.since) / swing : 1;
    if (t >= 1) this.old = null;
    // Before a tunnel, the camera goes behind the truck in time.
    const inside = scenery.tunnelAt(at + 10, 10);
    const free = this.old ? between(poseFor(this.old.view, aspect), pose, t) : pose;
    const shown = inside ? between(free, poseInTunnel(aspect), inside) : free;
    const [from, to] = [placeOf(path, at, shown.from, scenery.heightAt), placeOf(path, at, shown.to, scenery.heightAt)];
    camera.position.set(from[0] - origin.x, from[1] - origin.y, from[2] - origin.z);
    camera.lookAt(to[0] - origin.x, to[1] - origin.y, to[2] - origin.z);
    this.shine(scenery.tunnelAt(at + shown.from.ahead / 4, 5));
    camera.fov = shown.lens;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    this.sky.mesh.position.copy(camera.position);

    const flat = () => 0;
    const eyeOf = (pose: typeof shown): Eye => {
      const [[x, , z], [tx, , tz]] = [placeOf(path, at, pose.from, flat), placeOf(path, at, pose.to, flat)];
      const long = Math.hypot(tx - x, tz - z);
      return { x, z, dx: (tx - x) / long, dz: (tz - z) / long, half: Math.atan(Math.tan((pose.lens * Math.PI) / 360) * aspect) };
    };
    const isSoonInside = scenery.tunnelAt(at + 25, 20) > 0;
    scenery.refresh(origin, [eyeOf(pose), ...(this.old ? [eyeOf(shown)] : []), ...(isSoonInside ? [eyeOf(poseInTunnel(aspect))] : [])], isAll);
    scenery.place(origin, (i) => spotAt(path, i));
    const beside = (view: View) => (view === 'beside' ? 1 : 0);
    this.drive(at, origin, now / 1000, this.old ? beside(this.old.view) + (beside(this.view) - beside(this.old.view)) * Math.min(1, t) : beside(this.view));

    if (now - this.lastLook < 400) return;
    this.lastLook = now;
    scenery.order(at, origin);
    const { ref } = scenery.aboutRoad(at) ?? {};
    options.onStatus({ kmh: Math.round(speedAt(path, options.driven())), next: rowsAt(path, this.stages, Math.floor(at), 2), kmLeft: (path.real[path.count - 1]! - realAt(path, at)) / 1000, ...(ref && { ref }) });
  }

  /** The other cars. `sideways` goes from 0 behind the truck to 1 beside it, where those in between shrink to nothing. */
  private drive(at: number, origin: Origin, seconds: number, sideways: number): void {
    const { path, scenery, carLights } = this;
    carLights.clear();
    const list = carsAt(at, this.options.isCalm ? 0 : seconds, (i) => scenery.aboutRoad(i)?.kind).flatMap(({ ahead, side, way, shade }) => {
      const size = isBetween({ side }) ? 1 - sideways : 1;
      if (size < 0.05) return [];
      const { x, z, dx, dz } = spotAt(path, at + ahead);
      const [px, py, pz] = [x - dz * side - origin.x, scenery.heightAt(at + ahead) - origin.y, z + dx * side - origin.z];
      for (const across of [0.62, -0.62]) {
        const lamp = (along: number, colour: Color, width: number) => carLights.add(px + dx * along - dz * across, py + 0.7, pz + dz * along + dx * across, width, colour);
        lamp(2.2 * way, lampColours.head, way < 0 ? 2.4 : 1.2);
        lamp(-2.2 * way, lampColours.tail, 0.9);
      }
      return [px, py, pz, Math.atan2(-dz * way, dx * way), size, size, size, shade];
    });
    carLights.finish();
    this.cars.fill([{ x: 0, z: 0, list: new Float32Array(list) }], { x: 0, z: 0 });
  }

  /** The light of the hour and the weather. `inside` goes from 0 under the sky to 1 in a tunnel. */
  private shine(inside: number): void {
    const { outside } = this.options;
    const outdoors = lightFor(hourOf(this.options.gameTime()), outside);
    const light = { ...outdoors, sunPower: outdoors.sunPower * (1 - 0.94 * inside), softPower: outdoors.softPower * (1 - 0.55 * inside), lamps: Math.max(outdoors.lamps, 0.85 * inside) };
    const weather = weatherOf(outside);
    const { sun, soft, room, sky, fog, scene } = this;
    sun.position.copy(new Vector3(...light.from).multiplyScalar(45));
    sun.color.setRGB(...light.sun, 'srgb');
    sun.intensity = light.sunPower;
    soft.color.setRGB(...light.above, 'srgb');
    soft.groundColor.setRGB(...light.below, 'srgb');
    soft.intensity = light.softPower;
    room.intensity = 0.33 + 1.1 * (1 - outdoors.lamps) * (1 - 0.6 * inside);
    scene.environmentIntensity = 0.06 + 0.6 * (1 - light.lamps);
    sky.paint(light);
    fog.color.setRGB(...light.horizon, 'srgb');
    [fog.near, fog.far] = [400, 3000]; // only for the truck, because the land has its own haze
    const glow = 1 / Math.tan((this.camera.fov * Math.PI) / 360);
    this.materials.set(light, weather, glow, this.scenery.reach);
    this.truck.setLamps(light.lamps, glow);
    this.scenery.setLamps(light.lamps);
  }

  dispose(): void {
    if (this.isGone) return;
    this.isGone = true;
    cancelAnimationFrame(this.pending);
    clearTimeout(this.timer);
    const { renderer } = this;
    renderer.domElement.removeEventListener('webglcontextlost', this.options.onLost);
    renderer.domElement.remove();
    this.scenery.dispose();
    this.truck.dispose();
    this.cars.dispose();
    this.carLights.dispose();
    this.sky.mesh.geometry.dispose();
    this.sky.mesh.material.dispose();
    this.materials.dispose();
    this.scene.environment?.dispose();
    this.sun.dispose();
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  }
}
