import {
  AmbientLight, DirectionalLight, Fog, type Group, HemisphereLight, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, PointLight, Scene, Vector3, WebGLRenderer,
} from 'three';
import { sharpness } from '../device';
import { cameraAt, type Frame, lens, type Size, targetOf } from '../framing';
import { idle } from '../idle';
import { isNewLight, type Light } from '../light';
import { isNear } from '../dog';
import { isNewWeather, natureOf, type Season, type Weather } from '../outside';
import { freeShapes } from '../models/kit';
import { freeMaterials, setGround, setLamps, setWeather } from '../models/materials';
import { createPlots } from '../models/plots';
import { createMark } from '../models/site';
import { createTown } from '../models/town';
import { createYard } from '../models/yard';
import type { Places } from '../places';
import type { Bed, YardPlan } from '../plan';
import type { PlotView } from '../plots';
import type { Models } from '../vehicle';
import { Dog } from './dog';
import { Falling } from './falling';
import { Sites } from './sites';
import { createSky } from './sky';
import { Vehicles } from './vehicles';

/** Everything that decides how the yard looks. */
export interface Picture {
  plan: YardPlan;
  /** What stands on each plot, in their order. Nothing is known about them when it is empty. */
  plots: readonly PlotView[];
  /** The plot that is open. */
  marked: number | null;
  size: Size; frame: Frame; light: Light; places: Places; models: Models; bed: Bed; season: Season | undefined; isChristmas: boolean; weather: Weather;
}

/** Who stands still in the yard, and can be clicked. The dog has no bed while he walks around. */
export interface Still { places: Places; bed: Bed | null }

interface Options {
  level: 'full' | 'light';
  /** Without driving vehicles, and with a dog who only sleeps. */
  isCalm: boolean;
  picture: Picture;
  onStill: (still: Still) => void;
  onLost: () => void;
}

/** Radius around each yard that gets shadows. */
const shadows = { small: 50, medium: 66, large: 90 };
/** Pictures per second while something drives or walks, and while only a crane turns slowly. */
const rates = { drive: 30, build: 20 };

/** The yard in 3D. It draws only when something has changed. */
export class YardScene {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(lens, 1, 4, 1300);
  private sun = new DirectionalLight();
  private soft = new HemisphereLight();
  /** Light from all sides, instead of real reflections, which take long to prepare and hardly show from up here. */
  private room = new AmbientLight('#c4cfdc');
  private lamps = [0, 1].map(() => new PointLight('#ffdba6', 0, 60));
  private sky = createSky();
  private fog = new Fog('#000');
  private vehicles: Vehicles;
  private dog: Dog;
  private falling = new Falling();
  /** The town and the yard, as they are in one season. */
  private scenery: { town: Group; yard: Group; plan: YardPlan; season: Season | undefined; isChristmas: boolean } | null = null;
  private plots: { model: Group; key: string } | null = null;
  private sites = new Sites();
  private mark = createMark();
  private weather?: Weather;
  private still: Still = { places: new Map(), bed: 'blanket' };
  private level: 'full' | 'light';
  private size: Size = { width: 0, height: 0 };
  private frame?: Frame;
  private light?: Light;
  private isResting = false;
  private pending = 0;
  private last = 0;
  /** Wakes the dog now and then. */
  private timer = 0;
  /** Begins the next shift on the building sites. */
  private shift = 0;

  /** Throws when the browser has no WebGL. Everything that takes time is done in small steps, so that the page can work in between. */
  static async open(host: HTMLElement, options: Options, isGone: () => boolean): Promise<YardScene | null> {
    const yardScene = new YardScene(host, options);
    const { scene, renderer, camera, vehicles, dog } = yardScene;
    const { places, models, season, isChristmas, plan } = options.picture;
    const nature = natureOf(season);
    let town: Group;
    const steps = [
      () => { town = createTown(plan, nature); },
      () => yardScene.place({ town, yard: createYard(plan, nature, isChristmas), plan, season, isChristmas }),
      () => yardScene.furnish(options.picture),
      () => scene.add(vehicles.group, vehicles.crowd.group, dog.mesh, yardScene.falling.group, yardScene.sites.group, yardScene.mark),
      ...[...places.keys()].map((id) => () => vehicles.prepare(models.get(id)!)),
      () => yardScene.set(options.picture, false),
      () => renderer.compileAsync(scene, camera),
    ];
    try {
      for (const step of steps) {
        await idle(300);
        if (isGone()) break;
        await step();
      }
    } catch (e) {
      yardScene.dispose();
      throw e;
    }
    if (!isGone()) return yardScene;
    yardScene.dispose();
    return null;
  }

  private constructor(host: HTMLElement, private options: Options) {
    this.level = options.level;
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.addEventListener('webglcontextlost', options.onLost);
    host.append(this.renderer.domElement);
    const tell = (news: Partial<Still>) => options.onStill(this.still = { ...this.still, ...news });
    this.vehicles = new Vehicles((places) => tell({ places }));
    this.dog = new Dog((bed) => tell({ bed }));

    const { sun } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(options.level === 'full' ? 2048 : 1024);
    sun.shadow.normalBias = 0.05;
    sun.shadow.bias = -0.0005;
    sun.shadow.camera.near = 1;
    this.mark.visible = false;
    this.mark.traverse((part) => { part.castShadow = false; });
    this.scene.fog = this.fog;
    this.scene.add(this.sky.mesh, sun, sun.target, this.soft, this.room, ...this.lamps);
  }

  /** Shows a picture. Vehicles drive to new places if they are allowed to and somebody sees them. */
  show(picture: Picture): void {
    const isChanged = this.set(picture, !this.isResting && this.mayMove);
    if (isChanged || this.isResting) this.redraw();
    this.isResting = false;
    this.wait();
  }

  /** The dog is glad about a click. */
  pet(): void {
    if (this.isResting || !this.mayMove) return;
    this.dog.wish({ do: 'wag' });
    this.redraw();
  }

  /** Somebody touches the page, so the work on the building sites may be seen. */
  cheer(): void {
    this.sites.cheer();
  }

  private get mayMove(): boolean {
    return !this.options.isCalm && this.level === 'full';
  }

  /** Lets the dog stir after a while, if nothing else happens until then. */
  private wait(): void {
    if (this.isResting || !this.mayMove) return;
    const { pause } = this.sites;
    if (pause !== null && !this.shift && !this.sites.isMoving) {
      this.shift = window.setTimeout(() => {
        this.shift = 0;
        this.sites.start();
        this.redraw();
      }, pause * 1000);
    }
    this.timer ||= window.setTimeout(() => {
      this.timer = 0;
      this.dog.stir();
      this.redraw();
    }, this.dog.pause * 1000);
  }

  private stopWaiting(): void {
    clearTimeout(this.timer);
    this.timer = 0;
  }

  private stopWork(): void {
    clearTimeout(this.shift);
    this.shift = 0;
    this.sites.rest();
  }

  /** Draws nothing until the next call of show. */
  rest(): void {
    if (this.isResting) return;
    this.isResting = true;
    cancelAnimationFrame(this.pending);
    this.pending = 0;
    this.stopWaiting();
    this.stopWork();
    this.vehicles.settle();
    this.dog.settle();
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** A simpler picture for a slower device. */
  simplify(): void {
    this.level = 'light';
    this.sun.shadow.mapSize.setScalar(1024);
    this.sun.shadow.dispose();
    this.sun.shadow.map = null;
    this.resize(this.size);
  }

  /** Draws some pictures with new shadows and returns how many milliseconds each one took until the graphics card was done. */
  async measure(count: number): Promise<number[]> {
    const times: number[] = [];
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      this.renderer.shadowMap.needsUpdate = true;
      this.draw();
      await this.finish();
      times.push(performance.now() - start);
      await idle(300);
    }
    return times.slice(1); // the first one also moves all models to the graphics card
  }

  dispose(): void {
    cancelAnimationFrame(this.pending);
    this.stopWaiting();
    this.stopWork();
    const { domElement } = this.renderer;
    domElement.removeEventListener('webglcontextlost', this.options.onLost);
    domElement.remove();
    freeShapes(this.scene);
    this.vehicles.dispose();
    this.sky.mesh.material.dispose();
    this.sun.dispose();
    freeMaterials();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
  }

  /** Returns true when a new picture is needed. */
  private set(picture: Picture, mayMove: boolean): boolean {
    const { plan, marked, size, frame, light, places, models, bed, season, isChristmas, weather } = picture;
    let isChanged = false;
    const isNewPlan = plan !== this.scenery?.plan;
    if (isNewPlan || season !== this.scenery?.season || isChristmas !== this.scenery?.isChristmas) {
      const nature = natureOf(season);
      this.place({ town: createTown(plan, nature), yard: createYard(plan, nature, isChristmas), plan, season, isChristmas });
      isChanged = this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.furnish(picture)) isChanged = this.renderer.shadowMap.needsUpdate = true;
    const at = marked === null ? undefined : plan.plots[marked];
    if (this.mark.visible !== !!at || (at && (this.mark.position.x !== at.x || this.mark.position.z !== at.z))) {
      this.mark.visible = !!at;
      if (at) this.mark.position.set(at.x, 0, at.z);
      this.mark.rotation.y = ((at?.turn ?? 0) * Math.PI) / 180;
      isChanged = true;
    }
    if (size.width !== this.size.width || size.height !== this.size.height) {
      this.resize(size);
      isChanged = true;
    }
    if (isChanged || frame !== this.frame) {
      this.frame = frame;
      const { camera } = this;
      camera.position.set(...cameraAt(frame));
      camera.lookAt(...frame.target);
      camera.aspect = size.width / size.height;
      camera.setViewOffset(size.width, size.height, -frame.shift[0], -frame.shift[1], size.width, size.height);
      isChanged = true;
    }
    const isWeatherNew = !this.weather || isNewWeather(this.weather, weather);
    if (isWeatherNew) {
      this.weather = weather;
      this.falling.set(weather);
    }
    if (isWeatherNew || isChanged) {
      // Without fog, the houses behind the yard stay clear, however far away the camera is.
      this.fog.near = frame.distance + 40 - 75 * this.weather!.fog;
      this.fog.far = frame.distance + 260 - 165 * this.weather!.fog;
    }
    if (isWeatherNew || isNewPlan || !this.light || isNewLight(this.light, light)) {
      this.shine(light);
      isChanged = this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.vehicles.setChristmas(isChristmas)) isChanged = true;
    if (this.vehicles.setPlaces(places, models, mayMove && !isNewPlan)) isChanged = this.renderer.shadowMap.needsUpdate = true;
    if (this.dog.setBed(bed, mayMove)) isChanged = this.renderer.shadowMap.needsUpdate = true;
    return isChanged;
  }

  /** Puts the town and the yard of a season in the place of the old ones. */
  private place(scenery: NonNullable<YardScene['scenery']>): void {
    for (const old of this.scenery ? [this.scenery.town, this.scenery.yard] : []) {
      old.removeFromParent();
      freeShapes(old);
    }
    this.scene.add(scenery.town, scenery.yard);
    const { plan } = scenery;
    if (plan !== this.scenery?.plan) this.setPlan(plan);
    this.scenery = scenery;
  }

  /** Lamps, shadows and vehicles depend on the size of the yard. */
  private setPlan(plan: YardPlan): void {
    this.lamps.forEach((lamp, i) => lamp.position.set(plan.lights[i]!.x, 8, plan.lights[i]!.z));
    const { target, shadow: { camera } } = this.sun;
    const reach = shadows[plan.size];
    camera.left = camera.bottom = -reach;
    camera.right = camera.top = reach;
    camera.far = 160 + reach;
    camera.updateProjectionMatrix();
    target.position.set(...targetOf(plan));
    this.vehicles.setPlan(plan);
    setGround(plan);
  }

  /** Builds what stands on the plots. Returns false when nothing has changed there. */
  private furnish({ plan, plots, season }: Picture): boolean {
    const key = JSON.stringify([plan.size, season, plots]);
    if (key === this.plots?.key) return false;
    if (this.plots) {
      this.plots.model.removeFromParent();
      freeShapes(this.plots.model);
    }
    this.plots = { key, model: createPlots(plan, plots, natureOf(season)) };
    this.scene.add(this.plots.model);
    this.sites.set(plan, plots);
    return true;
  }

  private resize(size: Size): void {
    this.size = size;
    this.renderer.setPixelRatio(sharpness(size, devicePixelRatio, this.level));
    this.renderer.setSize(size.width, size.height);
  }

  private shine(light: Light): void {
    this.light = light;
    const { sun, soft, sky, fog } = this;
    const { plan } = this.scenery!;
    sun.position.set(...light.from).multiplyScalar(80 + shadows[plan.size] / 2).add(new Vector3(...targetOf(plan)));
    sun.color.setRGB(...light.sun, 'srgb');
    sun.intensity = light.sunPower;
    soft.color.setRGB(...light.above, 'srgb');
    soft.groundColor.setRGB(...light.below, 'srgb');
    soft.intensity = light.softPower;
    this.room.intensity = 0.33 + 1.45 * (1 - light.lamps);
    sky.paint(light);
    fog.color.setRGB(...light.horizon, 'srgb');
    for (const lamp of this.lamps) lamp.intensity = 210 * light.lamps;
    setLamps(light.lamps);
    setWeather(this.weather!.snow, this.weather!.rain, light.horizon);
  }

  private redraw(): void {
    this.pending ||= requestAnimationFrame(this.step);
  }

  private step = (now: number) => {
    this.pending = 0;
    const { vehicles, dog, sites } = this;
    dog.start(!vehicles.isMoving);
    const isMoving = this.isMoving;
    if (isMoving || sites.isMoving) {
      const rate = isMoving ? rates.drive : rates.build;
      const seconds = (now - this.last) / 1000;
      if (seconds < 0.9 / rate) return this.redraw();
      this.last = now;
      if (isMoving) this.move(Math.min(seconds, 2 / rate));
      sites.move(Math.min(seconds, 2 / rate));
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.draw();
    if (isMoving && !this.isMoving) this.stopWaiting(); // a new pause begins after every movement
    if (this.isMoving || sites.isMoving) return this.redraw();
    this.wait();
  };

  private get isMoving(): boolean {
    return this.vehicles.isMoving || this.dog.isMoving;
  }

  private move(seconds: number): void {
    const { vehicles, dog } = this;
    dog.move(seconds);
    // The dog looks up when somebody drives. Nobody starts while he walks around.
    if (vehicles.isMoving && !vehicles.isUnderWay && !dog.isWalking) dog.wish({ do: 'wake' });
    const arrived = vehicles.isUnderWay || !dog.isWalking ? vehicles.drive(seconds) : undefined;
    const at = arrived === undefined ? undefined : this.scenery!.plan.parking[arrived]!;
    if (at && isNear(at)) dog.wish({ do: 'greet', at });
    dog.start(!vehicles.isMoving);
  }

  private draw(): void {
    this.vehicles.gather();
    this.renderer.render(this.scene, this.camera);
  }

  /** Waits until the graphics card has drawn everything, without holding up the page. */
  private finish(): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    gl.flush();
    return new Promise((done) => {
      const look = () => {
        if (!gl.isContextLost() && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) return void setTimeout(look, 1);
        gl.deleteSync(sync);
        done();
      };
      look();
    });
  }
}
