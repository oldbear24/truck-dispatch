import { AmbientLight, Color, DirectionalLight, Fog, HemisphereLight, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { RoutePoint } from '../../api';
import type { Vehicle } from '../../garage/catalogue/vehicles';
import { createReflections } from '../../garage/view/Stage';
import { sharpness } from '../../yard/device';
import { hourOf } from '../../yard/light';
import { type Outside, type Season, weatherOf } from '../../yard/outside';
import { awayBy, type Bird, birdBehind, birdLens, eyeAbove, liftOver, turned } from '../bird';
import { between, type Eye, type Look, keepInSight, moved, placeOf, type Pose, poseAt, poseBehindHelpInTunnel, poseFor, poseInTunnel, poseOverHelp, type View } from '../camera';
import { Course, type Plan } from '../course';
import { coloursFor } from '../looks';
import { type Sky, skyOf } from '../../sky/sky';
import { chance, createPath, type Path, realAt, seenMore, shorter, type Spot, spotAt, step } from '../path';
import { countryNear, crossingOf, type GameCity, landmarksOf, type OpenedBorder, rowsAt, type Sign, stagesOf, type Stage } from '../signs';
import { onBack } from '../round';
import { smokeOf } from '../smoke';
import { spaceOf } from '../space';
import { carsAt, isBetween, tailsAhead } from '../traffic';
import { type Air, airOf, awakeAt, duskAt, flashAt, isSunUp, lightOn } from '../weather';
import { Crowd, Glow, type Origin } from './batches';
import { type Found, FindScene } from './findScene';
import { Heaven } from './heaven';
import { Materials } from './materials';
import { Numbers } from './numbers';
import type { RideStage } from '../stages';
import { type Person, Walker } from './driver';
import { startWorker, takeWarm } from '../warm';
import { Scenery, sight } from './scenery';
import { createShape } from './shapes';
import { Showers, Spray } from './showers';
import { Smoke } from './smoke';
import { StopScene } from './stop';
import { lampColours, Truck } from './truck';

/** What stands beside the picture in words. */
export interface Status { /** The stage while the truck stands, or null while it drives. */ stop: RideStage | null; kmh: number; ref?: string; next: Sign['rows']; kmLeft: number }

export interface Options {
  route: readonly RoutePoint[];
  plan: Plan;
  /** How much faster the game is than reality. */
  speed: number;
  /** The real time in milliseconds, on the clock of the plan. */
  now: () => number;
  /** The time in the game in milliseconds, for the light. */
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
  /** The vehicle of another company. */
  isOther?: boolean;
  /** Borders that the companies have opened together. A sign stands at each of them. */
  borders?: readonly OpenedBorder[];
  /** One picture from time to time, instead of a film. */
  isCalm: boolean;
  onStatus: (status: Status) => void;
  onLost: () => void;
}

/** Milliseconds: the most that a start may take, one swing of the camera, and the pause between two pictures without movement. */
const [longestStart, swing, pause] = [9000, 1400, 8000];
/** More pictures per second only cost power. */
const shortest = 1000 / 62;
/** Milliseconds in which the picture gets dark. */
const darkens = 380;
/** A device that needs longer for a picture gets a simpler one. */
const tooLong = 36;

/** Goes closer to a value, most of the way in a second. */
const approach = (from: number, to: number, seconds: number) => (seconds > 0.3 || Math.abs(to - from) < 0.01 ? to : from + (to - from) * (1 - Math.exp(-2.1 * seconds)));

const glint = new Color();
const below = new Color();
/** The warm air when the sun goes down, as in heaven.ts. */
const evening = new Color('#ff995c');

/** A truck on its way in 3D. */
export class RideScene {
  private renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  private scene = new Scene();
  private camera = new PerspectiveCamera(40, 1, 0.9, 3400);
  private sun = new DirectionalLight();
  private soft = new HemisphereLight();
  private room = new AmbientLight('#c4cfdc');
  private fog = new Fog('#000');
  private materials: Materials;
  private path: Path;
  private stages: Stage[];
  private truck: Truck;
  private scenery: Scenery;
  private sky: Heaven;
  private showers: Showers;
  private finds: FindScene;
  private origin: Origin = { x: 0, y: 0, z: 0 };
  private spray: Spray;
  private air: Air = airOf(undefined, 12);
  private cars: Crowd;
  /** The light of others on the road in front of them. */
  private beams: Crowd;
  private carLights: Glow;
  /** Behind an engine that nobody has cared for. */
  private smoke: Smoke | null = null;
  /** The number plates of all others. */
  private numbers: Numbers;
  private level: 'full' | 'light' = 'full';
  private size = { width: 1, height: 1 };
  private view: View;
  /** The view before the last change, and when it changed. */
  private old: { view: View; since: number } | null = null;
  /** The view from above, as somebody has turned it, and how much higher it is because of the land. */
  private bird: Bird | null = null;
  private birdLift = 0;
  private pending = 0;
  private timer = 0;
  private last = 0;
  private lastLook = -Infinity;
  private times: number[] = [];
  private isGone = false;
  private course: Course;
  /** What stands at the road where the truck stops, and the version of the course that it belongs to. */
  private around: StopScene | null = null;
  private version = 0;
  private walker: Walker | null = null;
  private lastPlace = 0;
  /** When the picture has got dark, to put the truck somewhere else. */
  private darkAt: number | null = null;
  /** Up to here, in metres, one sees trees and houses. */
  private visible = 0;
  /** From 0 to 1: how much the view looks at a stop, how much it sways, how much of the lamps of the truck is on, and how dark it is. */
  private focus = 0;
  private look: Look = 'around';
  private sway = 0;
  private lit = 1;
  private night = 0;
  /** How much the lamps of vehicles are on, and how large their glow is for the camera. */
  private lights = { lamps: 0, glow: 1 };
  /** Metres around the truck that get shadows. Where a service truck stands behind it, there are more. */
  private shaded = 15;

  static async open(host: HTMLElement, options: Options, isGone: () => boolean): Promise<RideScene | null> {
    const ride = new RideScene(options, host.clientWidth < 700 ? sight.small : sight.large);
    try {
      ride.renderer.domElement.addEventListener('webglcontextlost', options.onLost);
      ride.resize(host.clientWidth, host.clientHeight);
      // The land is made in the worker, and meanwhile the graphics card gets ready.
      ride.prepare();
      const others = [document.fonts.load('640 20px "Sofia Sans Semi Condensed Variable"', 'Úž').catch(() => {}), ride.renderer.compileAsync(ride.scene, ride.camera)];
      const start = performance.now();
      while (!ride.prepare() && performance.now() - start < longestStart && !isGone()) await ride.scenery.news();
      await Promise.all(others);
    } catch (e) {
      ride.dispose();
      throw e;
    }
    if (isGone()) {
      ride.dispose();
      return null;
    }
    host.append(ride.renderer.domElement);
    // The truck has gone on in the meantime.
    ride.course.motion = null;
    ride.go();
    return ride;
  }

  private constructor(private options: Options, private reach: number) {
    const { route, cities, vehicle, trailer, driver, map, heights, outside, view } = options;
    this.view = view;
    // Perhaps its land was begun before anybody clicked. Otherwise the worker starts while the way is made here.
    const warm = takeWarm(route);
    const worker = warm?.worker ?? startWorker();
    this.path = warm?.path ?? createPath(route, seenMore);
    this.stages = stagesOf(this.path, cities);
    this.truck = new Truck(vehicle, trailer, driver);
    const materials = this.materials = new Materials(outside?.season);
    const { renderer, scene, sun } = this;
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    this.scenery = new Scenery(worker, this.path, this.stages, landmarksOf(this.path, cities), map, heights, materials, outside?.season, reach, lampColours.head, warm?.kept);
    this.course = new Course(this.path, options.plan, (at) => this.scenery.groundAt(at), trailer?.model ?? null, options.speed / shorter, this.truck.ends);
    this.walker = driver && new Walker(driver);
    this.cars = new Crowd(createShape('car', true, false), materials.things, coloursFor('car'));
    this.beams = new Crowd(createShape('beam', true, false), materials.pool, ['#ffffff']);
    this.carLights = new Glow(materials.halo, 90);
    this.sky = new Heaven(reach < sight.large);
    this.scenery.stand((options.borders ?? []).flatMap((border): Sign[] => { const at = crossingOf(this.path, border); return at === null ? [] : [{ at, kind: 'welcome', country: 'PL', isMotorway: false, rows: [], words: border.words }]; }));
    this.showers = new Showers(reach < sight.large);
    this.finds = new FindScene(this.path, this.scenery, materials);
    this.spray = new Spray(materials.smoke);
    this.numbers = new Numbers(materials);
    const amount = smokeOf(vehicle);
    if (amount) scene.add((this.smoke = new Smoke(materials.smoke, this.truck.outlets, amount)).mesh);

    sun.castShadow = true;
    sun.shadow.autoUpdate = false;
    sun.shadow.mapSize.setScalar(1024);
    sun.shadow.normalBias = 0.04;
    sun.shadow.bias = -0.0006;
    Object.assign(sun.shadow.camera, { left: -15, right: 15, bottom: -15, top: 15, near: 1, far: 90 });
    scene.fog = this.fog;
    scene.environment = createReflections(renderer);
    scene.add(this.sky.group, this.showers.group, this.spray.mesh, this.beams.mesh, this.finds.group, sun, sun.target, this.soft, this.room, this.scenery.group, this.truck.group, this.cars.mesh, this.carLights.mesh, this.numbers.mesh, ...(this.walker ? [this.walker.group] : []));
  }

  /** Loads the road and the closest land before the first picture. The rest grows around it later, but not without movement. */
  private prepare(): boolean {
    const { at } = this.course.motion ?? this.course.advance(this.options.now(), 0);
    const isReady = this.scenery.order(at, spotAt(this.path, at), this.options.isCalm ? 330 : 60, this.options.isCalm || this.course.isStopNear(this.options.now()) ? 330 : 90);
    if (!isReady) return false;
    // The road is there now, so the truck finds the place where it stands.
    this.course.motion = null;
    const there = this.course.advance(this.options.now(), 0).at;
    // The land there has to come, too.
    if (Math.abs(there - at) > 12) return false;
    this.place(performance.now(), true);
    return true;
  }

  resize(width: number, height: number): void {
    this.size = { width: Math.max(1, width), height: Math.max(1, height) };
    this.renderer.setPixelRatio(sharpness(this.size, devicePixelRatio, this.level));
    this.renderer.setSize(this.size.width, this.size.height);
    this.sky.resize(this.size.height, this.renderer.getPixelRatio());
    if (this.options.isCalm && this.last) this.draw(performance.now());
  }

  /** What is behind the truck can change on the way: another trailer, or its cargo. */
  setTrailer(trailer: Vehicle | null): void {
    if (JSON.stringify(trailer) === JSON.stringify(this.options.trailer)) return;
    this.options.trailer = trailer;
    this.course.trailer = trailer?.model ?? null;
    this.truck.group.removeFromParent();
    this.truck.dispose();
    this.truck = new Truck(this.options.vehicle, trailer, this.options.driver);
    this.course.ends = this.truck.ends;
    this.scene.add(this.truck.group);
    this.version = -1; // what stands there has to know where the truck ends now
    if (this.options.isCalm && this.last) this.draw(performance.now());
  }

  /** The weather changes on the way. Another season has other trees and fields, so that needs a new scene. */
  setOutside(outside: Outside | undefined): void {
    this.options.outside = outside;
    if (this.options.isCalm && this.last) this.draw(performance.now());
  }

  setView(view: View): void {
    if (view === this.view) return;
    this.old = this.options.isCalm ? null : { view: this.view, since: performance.now() };
    this.view = view;
    if (this.options.isCalm) this.draw(performance.now());
  }

  /** Somebody turns the view from above: pixels to the right and down, and how many times as far away. */
  turn(right: number, down: number, times = 1): void {
    if (!this.bird) return;
    this.bird = turned(this.bird, right, down, times, this.reach);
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
    this.reach = sight.slow;
    this.renderer.shadowMap.enabled = false;
    this.sun.castShadow = false;
    this.resize(this.size.width, this.size.height);
  }

  private isShadowOld = false;
  private draw(now: number): void {
    // After a pause, such as in a page in the background, the land is somewhere else, and nobody sees a jerk.
    const wasAway = now - this.last > 300;
    this.last = now;
    const isAll = this.options.isCalm || wasAway;
    this.place(now, isAll);
    // The shadow moves with the truck and hardly changes, so every second picture is enough for it.
    this.isShadowOld = isAll || !this.isShadowOld;
    if (this.isShadowOld) this.sun.shadow.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }

  /** Puts everything where it is now. */
  private place(now: number, isAll: boolean): void {
    const { path, scenery, truck, camera, size, options } = this;
    const { course } = this;
    const time = options.now();
    const passed = this.lastPlace ? (now - this.lastPlace) / 1000 : 0;
    if (this.cross(now)) isAll = true;
    const motion = course.advance(time, passed);
    const { at, speed } = motion;
    this.lastPlace = now;
    const origin = { ...spotAt(path, at), y: scenery.heightAt(at) };
    const wayOf = (i: number): Spot => { const spot = spotAt(path, i); const side = course.sideAt(i); return { ...spot, x: spot.x - spot.dz * side, z: spot.z + spot.dx * side }; };
    truck.put(wayOf, motion, origin, scenery.heightAt, now / 1000);
    this.finds.shift(origin.x - this.origin.x, origin.y - this.origin.y, origin.z - this.origin.z);
    this.origin = { x: origin.x, y: origin.y, z: origin.z };
    this.finds.update(origin, at, this.today(), now, options.isCalm);
    this.smoke?.update((ahead, side) => {
      const { x, z, dx, dz } = wayOf(at + ahead / step);
      return [x - dz * side - origin.x, scenery.heightAt(at + ahead / step) - origin.y, z + dx * side - origin.z];
    }, options.isCalm ? 3 : now / 1000, speed, this.night, this.lit);
    this.numbers.clear();
    this.stand(origin, time, now, options.isCalm ? Infinity : passed);

    const aspect = size.width / size.height;
    // Where the truck stops, one looks at everything that is there.
    if (course.stop) this.look = course.stop.layout.look;
    this.focus = approach(this.focus, course.stop && (course.stop.at - at) * step < 40 && at - course.stop.at < 1 ? 1 : 0, isAll ? Infinity : passed);
    // Many cars take the place of the last houses in the distance.
    scenery.reach = this.reach * (1 - 0.18 * (course.stop?.stage.kind === 'trouble' ? this.focus : 0));
    // The land grows from the truck to the distance.
    const known = Math.max(90, Math.min(scenery.reach, scenery.known));
    this.visible = isAll ? known : Math.max(this.visible - 400 * passed, Math.min(known, this.visible + 260 * passed));
    this.sway = approach(this.sway, course.isStanding && !options.isCalm ? 1 : 0, isAll ? Infinity : passed);
    const side = course.sideAt(at);
    // One sees everything from the side. From behind, the view stays, unless somebody stands there.
    const there = (view: View): Pose | null => (view === 'beside' ? poseAt(this.look, aspect) : this.look === 'help' ? poseOverHelp(aspect) : null);
    const [front] = this.truck.ends;
    const poseOf = (view: View): Pose => { const pose = this.focus > 0 ? there(view) : null; const plain = poseFor(view, aspect, front); const free: Pose = view === 'dog' ? plain : { ...plain, from: { ...plain.from, up: plain.from.up + scenery.liftAt(at, view === 'beside' ? 'beside' : 'behind') } }; return moved(pose ? between(free, pose, this.focus) : free, side, 4 * this.sway * Math.sin(now / 9000)); };
    const pose = poseOf(this.view);
    const t = this.old ? (now - this.old.since) / swing : 1;
    if (t >= 1) this.old = null;
    // How much the camera is above the truck, from 0 to 1.
    const isBird = (view: View) => (view === 'bird' ? 1 : 0);
    const rise = this.old ? isBird(this.old.view) + (isBird(this.view) - isBird(this.old.view)) * Math.min(1, t) : isBird(this.view);
    const above = rise * rise * (3 - 2 * rise);
    // Before a tunnel, the camera goes behind the truck in time.
    const free = this.old ? between(poseOf(this.old.view), pose, t) : pose;
    // Behind a service truck, it can still be in the tunnel that the truck has left.
    const helped = this.look === 'help' ? this.focus : 0;
    // At the end of the tunnel, it only leaves its place behind the truck when it has room beside it.
    const leaves = scenery.tunnelAt(at - 7, 7);
    const inside = (1 - above) * Math.max(scenery.tunnelAt(at + 10, 10), leaves, helped * scenery.tunnelAt(at + free.from.ahead / step, 4));
    const shown = inside ? between(free, helped ? between(poseInTunnel(aspect), poseBehindHelpInTunnel(aspect), helped) : poseInTunnel(aspect), inside) : free;
    const [from, to] = [placeOf(path, at, shown.from, scenery.heightAt), placeOf(path, at, shown.to, scenery.heightAt)];
    camera.position.set(from[0] - origin.x, from[1] - origin.y, from[2] - origin.z);
    const goal = keepInSight([from[0] - origin.x, from[1] - origin.y, from[2] - origin.z], [to[0] - origin.x, to[1] - origin.y, to[2] - origin.z], Math.atan(Math.tan((shown.lens * Math.PI) / 360) * aspect));
    camera.fov = shown.lens;
    let birdEye: Eye | null = null;
    if (above) {
      this.bird ??= birdBehind(origin.dx, origin.dz, aspect);
      this.bird = turned(this.bird, 0, 0, 1, scenery.reach);
      const away = awayBy(this.bird);
      const lift = liftOver(away, (x, z) => (scenery.landAt(x + origin.x, z + origin.z) ?? -Infinity) - origin.y, scenery.tunnelAt(at, 4) > 0.4);
      // It goes up in time and comes down slowly.
      this.birdLift = approach(this.birdLift, lift, isAll ? Infinity : passed * (lift > this.birdLift ? 2.4 : 0.5));
      const high = Math.max(away[1] + this.birdLift, (scenery.landAt(away[0] + origin.x, away[2] + origin.z) ?? -Infinity) - origin.y + 4);
      camera.position.lerp(new Vector3(away[0], high, away[2]), above);
      goal.forEach((v, i) => { goal[i] = v + ((i === 1 ? 1.5 : 0) - v) * above; });
      camera.fov += (birdLens - camera.fov) * above;
      birdEye = eyeAbove(away[0] + origin.x, away[2] + origin.z, high, away, aspect);
    } else {
      this.bird = null;
      this.birdLift = 0;
    }
    this.materials.lookFromAbove(above);
    camera.lookAt(...goal);
    this.shine((1 - above) * scenery.tunnelAt(at + shown.from.ahead / 4, 5), isAll);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const seconds = options.isCalm ? 0 : now / 1000;
    this.sky.move(camera.position, origin.x, origin.z, seconds);
    this.sky.strike(this.air.isStormy && !options.isCalm ? flashAt(seconds) : null);
    this.fall(origin, speed, passed, at + (1 - above) * (shown.from.ahead / step));
    // Every drop lies between two of a few places behind the truck. Asking the way for each of them would take much longer.
    const behind = new Map<number, { x: number; y: number; z: number; dx: number; dz: number }>();
    const placeAt = (n: number) => {
      let spot = behind.get(n);
      if (!spot) behind.set(n, (spot = { ...wayOf(at + n), y: scenery.heightAt(at + n) }));
      return spot;
    };
    this.spray.update((ahead, side) => {
      const n = Math.floor(ahead / step);
      const [a, b, t] = [placeAt(n), placeAt(n + 1), ahead / step - n];
      const mix = (from: number, to: number) => from + (to - from) * t;
      return [mix(a.x - a.dz * side, b.x - b.dz * side) - origin.x, mix(a.y, b.y) - origin.y, mix(a.z + a.dx * side, b.z + b.dx * side) - origin.z];
    }, truck.ends[1], options.isCalm ? 3 : now / 1000, speed, Math.max(this.air.rain, 0.55 * this.air.snowfall, 0.3 * this.air.snow), [0.62, 0.66, 0.72].map((v) => v * (1 - 0.86 * this.night)));

    const flat = () => 0;
    const eyeOf = (pose: typeof shown): Eye => {
      const [[x, , z], [tx, , tz]] = [placeOf(path, at, pose.from, flat), placeOf(path, at, pose.to, flat)];
      const long = Math.hypot(tx - x, tz - z);
      return { x, z, dx: (tx - x) / long, dz: (tz - z) / long, half: Math.atan(Math.tan((pose.lens * Math.PI) / 360) * aspect) };
    };
    const isSoonInside = scenery.tunnelAt(at + 25, 20) > 0 || leaves > 0;
    scenery.refresh(origin, [...(birdEye ? [birdEye] : []), ...(birdEye && !this.old ? [] : [eyeOf(pose)]), ...(this.old ? [eyeOf(shown)] : []), ...(isSoonInside ? [{ ...eyeOf(poseInTunnel(aspect)), far: 210 }] : []), ...(helped && inside ? [eyeOf(poseBehindHelpInTunnel(aspect))] : [])], isAll);
    scenery.place(origin, (i) => spotAt(path, i));
    const beside = (view: View) => (view === 'beside' ? 1 : 0);
    this.drive(at, origin, now / 1000, this.old ? beside(this.old.view) + (beside(this.view) - beside(this.old.view)) * Math.min(1, t) : beside(this.view));

    if (scenery.isHungry) scenery.order(at, origin);
    if (now - this.lastLook < 400) return;
    this.lastLook = now;
    if (!scenery.isHungry) scenery.order(at, origin);
    const { ref } = scenery.aboutRoad(at) ?? {};
    options.onStatus({ stop: course.isStanding ? course.stop!.stage : null, kmh: Math.round((speed * 3.6 * shorter) / options.speed), next: rowsAt(path, this.stages, Math.floor(at), 2), kmLeft: (path.real[path.last]! - realAt(path, at)) / 1000, ...(ref && { ref }) });
  }

  /** The truck cannot always drive to its place in time. Then the picture gets dark, and shows it there. Tells whether everything is new. */
  private cross(now: number): boolean {
    const { course, scenery, path, options, renderer: { domElement: { style } } } = this;
    if (this.darkAt === null) {
      if (!course.needsCut) return false;
      if (options.isCalm) {
        course.cut();
        return true;
      }
      this.darkAt = now;
      style.transition = `opacity ${darkens}ms`;
      style.opacity = '0';
      return false;
    }
    const long = now - this.darkAt;
    if (long < darkens + 30) return false;
    course.cut();
    const { at } = course.motion!;
    if (!scenery.order(at, spotAt(path, at), 160) && long < 5000) return true;
    this.darkAt = null;
    style.opacity = '1';
    return true;
  }

  /** Builds what stands at the road, and moves it. */
  private stand(origin: Origin, time: number, now: number, passed: number): void {
    const { course, path, scenery, options, truck, walker } = this;
    if (this.version !== course.version) {
      this.version = course.version;
      this.around?.dispose();
      this.around = course.stop && new StopScene(path, course.stop, scenery.heightAt, scenery.groundAt(course.stop.at)?.road.right ?? 2.3, truck.ends, this.materials, options.outside?.season);
      if (this.around) this.scene.add(this.around.group);
      scenery.clear(course.stop && spaceOf(path, course.stop, scenery.groundAt(course.stop.at)?.road.right ?? 2.3, truck.ends));
    }
    const { stop } = course;
    const clock = stop && course.clock(time);
    if (this.around && clock) this.around.update(origin, clock, now / 1000, this.night, this.lights, (prop, id, place, turn, size) => this.numbers.add(prop, id, () => this.countryAt(stop.at), place, turn, size));
    // The driver gets out some moments after the truck has stopped, and is back in time.
    const isOut = stop !== null && clock !== null && course.isStanding && stop.layout.driver !== 'in' && clock.since > 2.5 && clock.rest > 3;
    truck.setDriver(!isOut);
    if (walker) {
      walker.group.visible = isOut && stop.layout.driver === 'beside';
      if (walker.group.visible) {
        const isBroken = stop!.stage.kind === 'repair';
        const [ahead, side] = [truck.ends[0] + (isBroken ? 3.9 : 1.8), stop!.layout.aside.side + (isBroken ? 0.7 : -2)];
        const { x, z, dx, dz } = spotAt(path, stop!.at + ahead / step);
        walker.group.position.set(x - dz * side - origin.x, scenery.heightAt(stop!.at + ahead / step) - origin.y + 0.03, z + dx * side - origin.z);
        walker.group.rotation.y = Math.atan2(-dz, dx) + (isBroken ? 2.4 : 1.2);
        walker.move(now / 1000);
      }
    }
    // Who takes a break needs no light.
    const isDark = course.isStanding && stop !== null && ['break', 'rest', 'swap', 'refuel', 'service', 'loading', 'unloading'].includes(stop.stage.kind) && clock!.since > 1.5 && clock!.rest > 1.5;
    this.lit = approach(this.lit, isDark ? 0 : 1, passed);
  }

  /** What decides about the things for the album. */
  private today(): { day: number; season: Season; hour: number; air: Air } {
    const time = this.options.gameTime();
    const day = Math.floor(time / 86_400_000);
    this.scenery.day = day;
    return { day, season: this.options.outside?.season ?? 'summer', hour: hourOf(time), air: this.air };
  }

  /** Somebody taps the picture, in points of the page. Tells what is there for the album, and lets it shine. */
  tap(x: number, y: number): Found | null {
    const found = this.finds.tap(x, y, this.size.width, this.size.height, this.camera, this.origin, this.today(), this.options.isOther ?? false, performance.now());
    if (found && this.options.isCalm) this.draw(performance.now());
    return found;
  }

  /** Rain and snow around the camera. `at` is the sample below it, because nothing falls in a tunnel. */
  private fall(origin: Spot, speed: number, passed: number, at: number): void {
    const { camera, air, size, showers } = this;
    const open = 1 - this.scenery.tunnelAt(at, 2);
    const scale = (size.height * this.renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    showers.update(camera.position, air, new Vector3(origin.x, 0, origin.z), new Vector3(origin.dx, 0, origin.dz).multiplyScalar(speed), this.options.isCalm ? 0 : passed, open, this.horizon.map((v) => v * (1 - 0.35 * this.night)), scale);
  }
  private horizon: readonly number[] = [1, 1, 1];

  private countryAt(at: number): string | undefined {
    const { x, z } = spotAt(this.path, at);
    return this.scenery.aboutRoad(at)?.country ?? countryNear(this.path, this.options.cities, x, z);
  }

  /** The other cars. `sideways` goes from 0 behind the truck to 1 beside it, where those in between shrink to nothing. */
  private drive(at: number, origin: Origin, seconds: number, sideways: number): void {
    const { path, scenery, carLights } = this;
    carLights.clear();
    const { lamps } = this.lights;
    const beams: number[] = [];
    const today = this.today();
    this.finds.begin();
    const kindAt = (i: number) => scenery.aboutRoad(i)?.kind;
    const list = carsAt(at, this.options.isCalm ? 0 : seconds, kindAt).flatMap(({ ahead, side, way, shade, id, size: whole }) => {
      const { stop } = this.course;
      // Nobody drives through a barrier.
      const isStopped = stop?.layout.isBlocked && (way > 0 || !stop.layout.isWide);
      const size = whole * (isStopped ? Math.max(0, Math.min(1, (stop.at - 40 - at - ahead) / 20)) : 1) * (isBetween({ side }) ? 1 - sideways : 1);
      if (size < 0.05) return [];
      const ring = way < 0 ? scenery.ringAt(at + ahead) : undefined;
      // Whoever comes towards the truck goes around the other part of a ring.
      const there = ring && onBack(ring, (ring.close - at - ahead) / (ring.close - ring.open));
      const { x, z, dx, dz } = there ? { ...there, dx: -there.dx, dz: -there.dz } : spotAt(path, at + ahead);
      const beside = there ? 0 : side;
      const [px, py, pz] = [x - dz * beside - origin.x, scenery.heightAt(at + ahead) - origin.y, z + dx * beside - origin.z];
      for (const across of [0.62, -0.62]) {
        const lamp = (along: number, colour: Color, width: number) => carLights.add(px + dx * along - dz * across, py + 0.7, pz + dz * along + dx * across, width, colour);
        lamp(2.2 * way, lampColours.head, way < 0 ? 2.4 : 1.2);
        lamp(-2.2 * way, lampColours.tail, 0.9);
      }
      const turn = Math.atan2(-dz * way, dx * way);
      if (lamps > 0.35 && ahead > -30 && ahead < 60) beams.push(px, py, pz, turn, size, size, size, 0);
      if (this.finds.drive(id, kindAt(at + ahead), today, px, py, pz, turn, size, () => this.numbers.nationOf(id) ?? this.countryAt(at + ahead) ?? 'DE')) return [];
      this.numbers.add('car', id, () => this.countryAt(at + ahead), { x: px, y: py, z: pz }, turn, size);
      return [px, py, pz, turn, size, size, size, shade];
    });
    this.beams.fill([{ x: 0, z: 0, list: new Float32Array(beams) }], { x: 0, z: 0 });
    if (lamps > 0.25) {
      // Far ahead, one only sees the red lights of others.
      for (const { ahead, side } of tailsAhead(at, this.options.isCalm ? 0 : seconds, (i) => scenery.aboutRoad(i)?.kind)) {
        const { x, z, dx, dz } = spotAt(path, at + ahead);
        for (const across of [0.7, -0.7]) carLights.add(x - dz * (side + across) - origin.x, scenery.heightAt(at + ahead) - origin.y + 0.8, z + dx * (side + across) - origin.z, 1.3, lampColours.tail);
      }
      // The posts beside the road throw the light of the truck back.
      const { x: ox, z: oz, dx, dz } = spotAt(path, at + 1);
      for (const [x, y, z] of scenery.postsAhead(at, 120)) {
        const ahead = (x - ox) * dx + (z - oz) * dz;
        const aside = Math.abs((z - oz) * dx - (x - ox) * dz);
        const bright = lamps * this.lit * Math.min(1, Math.max(0, (ahead - 7) / 8)) * Math.max(0, 1 - ahead / 115) * Math.max(0, 1 - aside / (4 + ahead * 0.42));
        if (bright > 0.04) carLights.add(x - origin.x, y + 0.84 - origin.y, z - origin.z, 0.5 + 0.35 * bright, glint.copy(lampColours.head).multiplyScalar(bright));
      }
    }
    carLights.finish();
    this.numbers.finish();
    this.cars.fill([{ x: 0, z: 0, list: new Float32Array(list) }], { x: 0, z: 0 });
  }

  private known: { hour: number; outside: Outside | undefined; air: Air; outdoors: ReturnType<typeof lightOn>; isSun: boolean; dusk: number } | null = null;
  /** How far inside a tunnel the sky was painted last. */
  private painted = -1;
  private skyAt(hour: number, outside: Outside | undefined) {
    const isNew = !this.known || Math.abs(hour - this.known.hour) > 1 / 60 || this.known.outside !== outside;
    if (isNew) {
      const air = airOf(outside, hour);
      this.known = { hour, outside, air, outdoors: lightOn(hour, outside, air), isSun: isSunUp(hour, outside), dusk: duskAt(hour, outside, air) };
    }
    return { ...this.known!, isNew };
  }

  /** The same day has the same wind for everybody. */
  private cloudsAt(hour: number, outside: Outside | undefined, time: number): Sky {
    const day = Math.floor(time);
    return skyOf({ ...(outside?.kind && { kind: outside.kind }), ...(outside?.season && { season: outside.season }), ...(outside?.next && { next: outside.next }), luck: [chance(day, 1, 91), chance(day, 2, 91)] }, hour);
  }

  /** The light of the hour and the weather. `inside` goes from 0 under the sky to 1 in a tunnel. */
  private shine(inside: number, isAll: boolean): void {
    const { outside } = this.options;
    const hour = hourOf(this.options.gameTime());
    // The sky changes slowly, so it is only worked out again after a minute of the game.
    const { air, outdoors, isSun, dusk, isNew } = this.skyAt(hour, outside);
    this.air = air;
    const light = { ...outdoors, sunPower: outdoors.sunPower * (1 - 0.94 * inside), softPower: outdoors.softPower * (1 - 0.55 * inside), lamps: Math.max(outdoors.lamps, 0.85 * inside) };
    const weather = weatherOf(outside);
    const { sun, soft, room, sky, fog, scene } = this;
    const hasHelper = this.course.stop?.layout.helper != null;
    const reach = hasHelper ? 22 : 15;
    if (this.shaded !== reach) {
      this.shaded = reach;
      Object.assign(sun.shadow.camera, { left: -reach, right: reach, bottom: -reach, top: reach });
      sun.shadow.camera.updateProjectionMatrix();
    }
    // Its middle is between both of them then.
    const { dx, dz } = spotAt(this.path, this.course.motion!.at);
    sun.target.position.set(hasHelper ? -11 * dx : 0, 0, hasHelper ? -11 * dz : 0);
    sun.position.copy(new Vector3(...light.from).multiplyScalar(45)).add(sun.target.position);
    sun.color.setRGB(...light.sun, 'srgb');
    sun.intensity = light.sunPower;
    soft.color.setRGB(...light.above, 'srgb');
    soft.groundColor.setRGB(...light.below, 'srgb');
    soft.intensity = light.softPower;
    room.intensity = (0.33 + 1.1 * (1 - outdoors.lamps) * (1 - 0.6 * inside)) * (1 - Math.max(0.3 * air.rain, air.isStormy ? 0.36 : 0));
    scene.environmentIntensity = 0.06 + 0.6 * (1 - light.lamps);
    const day = this.options.gameTime() / 86_400_000;
    const moon = ((day / 29.5) % 1) * 4;
    if (isNew || inside !== this.painted) sky.paint({ light, air, dusk, isSun, sky: this.cloudsAt(hour, outside, day), night: outdoors.lamps, phase: moon < 2 ? Math.max(0.4, moon) : Math.min(-0.4, moon - 4) });
    this.painted = inside;
    this.horizon = light.horizon;
    fog.color.setRGB(...light.horizon, 'srgb');
    // On a slow device the land can come later than the truck. Below the sky there is only air then.
    this.renderer.setClearColor(below.copy(fog.color).lerp(evening, dusk * 0.45));
    [fog.near, fog.far] = [400, 3000]; // only for the truck, because the land has its own haze
    const glow = 1 / Math.tan((this.camera.fov * Math.PI) / 360);
    this.materials.set(light, weather, glow, this.visible, isAll);
    // The shadows of clouds are only there while the sun shines between them.
    const shades = 0.3 * Math.min(1, outdoors.sunPower / 2.5) * Math.max(0, 1 - Math.abs(air.cover - 0.45) / 0.4) * (1 - inside);
    this.materials.setAir(air, light.horizon, this.scenery.heightAt(this.course.motion!.at) - this.scenery.floor, isSun ? shades : 0, this.sky.gone, awakeAt(hour));
    this.truck.setLamps(light.lamps * this.lit, glow);
    this.night = outdoors.lamps;
    this.lights = { lamps: light.lamps, glow };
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
    this.around?.dispose();
    this.walker?.dispose();
    this.scenery.dispose();
    this.truck.dispose();
    this.cars.dispose();
    this.carLights.dispose();
    this.numbers.dispose();
    this.smoke?.dispose();
    this.sky.dispose();
    this.showers.dispose();
    this.finds.dispose();
    this.spray.dispose();
    this.beams.dispose();
    this.materials.dispose();
    this.scene.environment?.dispose();
    this.sun.dispose();
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  }
}
