import { AmbientLight, Color, DirectionalLight, Fog, Group, HemisphereLight, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { createCarrier } from '../../garage/carriers/build';
import { plainLook } from '../../garage/carriers/look';
import type { Vehicle } from '../../garage/catalogue/vehicles';
import { sharpness } from '../../garage/view/device';
import { Model } from '../../garage/models/model';
import { Sea } from '../../map3d/sea';
import { chance } from '../../ride/path';
import { Heaven } from '../../ride/scene/heaven';
import { airOf, duskAt, flashAt, isSunUp, lightOn } from '../../ride/weather';
import { luckOf, skyOf } from '../../sky/sky';
import { swingOf, type Wave, waveHeight, wavesFor } from '../../sky/waves';
import type { Outside } from '../../yard/outside';
import { createFerry, createLighthouse, deck, ferrySize, othersOn, ownStand } from './ship';

/** What decides about the picture. Times of the day are those of the game. */
export interface SeaPicture {
  vehicle: Vehicle;
  trailer: Vehicle | null;
  /** "Travemünde – Helsinki" */
  line: string;
  /** Another number for each crossing, so that other vehicles are on board. */
  crossing: number;
  outside: Outside;
  /** The hour of the day, and the days since the game began, for the moon. */
  hour: number;
  day: number;
  /** Where the ship goes, in degrees from north. */
  course: number;
}
/** From where one looks: degrees round the ship from her bow, degrees up, and metres. */
export interface SeaLook { around: number; above: number; far: number }
export const firstLook: SeaLook = { around: 128, above: 15, far: 92 };
export const limitLook = ({ around, above, far }: SeaLook): SeaLook => ({ around: ((around % 360) + 360) % 360, above: Math.min(70, Math.max(2, above)), far: Math.min(520, Math.max(34, far)) });

/** Metres in a second. Twenty knots, as the real one. */
const pace = 10.3;
/** In each part of this many seconds, at most one other thing comes by. */
/** The ships that come towards us. The small one sails only now and then. */
const others = ['sea_1', 'sea_2', 'sea_1', 'sea_0'] as const;
const slot = 210;
const [truckHigh, shipHigh] = [deck + 2.4, 17];
const names = ['Merituuli', 'Aaltotar', 'Tyrsky'];

/** The own vehicle on a ferry on the open sea. Around her there is only water, so nothing can come too late. */
export class SeaScene {
  readonly canvas = document.createElement('canvas');
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(42, 1, 1, 15_000);
  private sun = new DirectionalLight();
  private soft = new HemisphereLight();
  private heaven: Heaven;
  private sea: Sea;
  /** Everything that moves with the ship. */
  private ship = new Group();
  private parts: Model[] = [];
  private passing: { group: Group; model: Model; of: number } | null = null;
  private waves: readonly Wave[] = [];
  private high = 0;
  private ahead: [x: number, z: number] = [1, 0];
  private light: { sky: Color; lit: Color; bright: number; shine: number; ice: number; lamps: number } | null = null;
  private size = { width: 1, height: 1 };
  private isStormy = false;
  private frames = 0;

  /** Throws when the browser has no WebGL. */
  constructor(private isSmall: boolean, onLost: () => void) {
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: !isSmall, powerPreference: 'high-performance' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = !isSmall;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.canvas.addEventListener('webglcontextlost', onLost, { once: true });
    this.heaven = new Heaven(isSmall);
    this.sea = new Sea(isSmall);
    const { sun } = this;
    sun.castShadow = !isSmall;
    sun.shadow.mapSize.setScalar(2048);
    sun.shadow.normalBias = 0.12;
    sun.shadow.bias = -0.0006;
    Object.assign(sun.shadow.camera, { left: -112, right: 112, top: 70, bottom: -70, near: 10, far: 520 });
    this.scene.add(this.heaven.group, this.sea.mesh, this.ship, sun, sun.target, this.soft, new AmbientLight('#ffffff', 0.18));
  }

  /** The vehicles on board are made once for a crossing. */
  load({ vehicle, trailer, line, crossing }: SeaPicture): void {
    for (const part of this.parts) part.dispose();
    this.ship.clear();
    const ferry = createFerry(names[Math.abs(crossing) % names.length]!, line);
    const stand = (model: Model, x: number, z: number) => { model.group.position.set(x, deck + 0.03, z); return model; };
    // Their middle is not at 0, because a truck is counted from its first axle.
    const place = (model: Model, x: number, z: number) => stand(model, x - (model.box.min.x + model.box.max.x) / 2, z);
    this.parts = [ferry, place(Model.of(vehicle, trailer), ownStand.x, ownStand.z), ...othersOn(crossing, this.isSmall ? 4 : 11).map((o) => place(Model.of(o.vehicle, o.trailer), o.at.x, o.at.z))];
    for (const part of this.parts) {
      part.group.traverse((o) => { o.castShadow = o.receiveShadow = true; });
      this.ship.add(part.group);
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** The sky, the light and the wind. Once a minute is often enough. */
  paint({ outside, hour, day, course }: SeaPicture): void {
    const air = airOf(outside, hour);
    const light = lightOn(hour, outside, air);
    const sky = skyOf({ kind: outside.kind, season: outside.season, next: outside.next, luck: luckOf(day, outside.airLuck) }, hour);
    this.heaven.paint({ light, air, dusk: duskAt(hour, outside, air), isSun: isSunUp(hour, outside), night: light.lamps, phase: (day / 29.5 % 1) * 2, sky });
    this.waves = wavesFor(sky.winds.sea);
    this.high = waveHeight(sky.winds.sea.kmh);
    this.isStormy = air.isStormy;
    const to = (course * Math.PI) / 180;
    this.ahead = [Math.sin(to), -Math.cos(to)];
    this.sun.color.setRGB(...light.sun, SRGBColorSpace);
    this.sun.intensity = light.sunPower;
    this.sun.position.set(...light.from).multiplyScalar(260);
    this.soft.color.setRGB(...light.above, SRGBColorSpace);
    this.soft.groundColor.setRGB(...light.below, SRGBColorSpace);
    this.soft.intensity = light.softPower;
    const { air: far } = this.heaven.colours;
    // Another ship goes into the haze at last, and in fog much sooner.
    this.scene.fog = new Fog(far, air.fog > 0.3 ? 120 : 900, air.fog > 0.3 ? 900 : 5200);
    // In the far north, there are floes in the winter.
    const ice = outside.season === 'winter' ? Math.max(0, Math.min(0.55, ((outside.lat ?? 55) - 58) * 0.3)) : 0;
    this.light = { sky: new Color().setRGB(...light.sky, SRGBColorSpace).lerp(far, 0.35), lit: new Color().setRGB(...light.sun, SRGBColorSpace), bright: Math.min(1, light.sunPower / 2.4), shine: Math.max(0, 1 - Math.max(0, air.cover - 0.45) * 2), ice, lamps: light.lamps };
    for (const part of this.parts) part.setLamps(part === this.parts[0] ? light.lamps : 0);
    this.passing?.model.setLamps(light.lamps);
    this.renderer.shadowMap.needsUpdate = true;
  }

  resize(size: { width: number; height: number }): void {
    this.size = size;
    const sharp = sharpness(size, devicePixelRatio, this.isSmall ? 'light' : 'full');
    this.renderer.setPixelRatio(sharp);
    this.renderer.setSize(size.width, size.height);
    this.heaven.resize(size.height, sharp);
  }

  /** One picture. `seconds` only has to go on, from any beginning. */
  draw({ around, above, far }: SeaLook, seconds: number): void {
    const { camera, ship, ahead: [ax, az], light, waves } = this;
    if (!light) return;
    const turn = Math.atan2(-az, ax);
    const own = { x: ax * pace * seconds, z: az * pace * seconds };
    const { up, pitch, roll } = swingOf(waves, own, this.ahead, ferrySize, seconds, 0.7);
    const calm = 1 - 0.9 * light.ice;
    ship.position.y = up * calm;
    ship.rotation.set(roll * calm, turn, pitch * calm, 'YZX');
    // From near by one looks at the own vehicle, and from far away at the whole ship.
    const wide = Math.min(1, Math.max(0, (far - 70) / 190));
    const at = (x: number, y: number, z: number) => new Vector3(ax * x - az * z, y + up * calm * 0.7, az * x + ax * z);
    const target = at(ownStand.x * (1 - wide), truckHigh + (shipHigh - truckHigh) * wide, ownStand.z * (1 - wide));
    const [a, b] = [(around * Math.PI) / 180, (above * Math.PI) / 180];
    const [cx, cz] = [Math.cos(a) * Math.cos(b) * far, Math.sin(a) * Math.cos(b) * far];
    camera.position.set(target.x + ax * cx - az * cz, Math.max(5 + this.high, target.y + Math.sin(b) * far), target.z + az * cx + ax * cz);
    camera.lookAt(target);
    camera.aspect = this.size.width / this.size.height;
    // On a narrow screen, one sees as much from side to side as on a square one.
    camera.fov = camera.aspect < 1 ? Math.min(75, (2 * Math.atan(Math.tan((21 * Math.PI) / 180) / camera.aspect) * 180) / Math.PI) : 42;
    camera.updateProjectionMatrix();
    this.pass(seconds);
    const { air, from } = this.heaven.colours;
    this.sea.move(waves, this.high, camera.position, { x: own.x + camera.position.x, z: own.z + camera.position.z }, 0, seconds,
      { sky: light.sky, air, lit: light.lit, from, bright: light.bright, shine: light.shine }, light.ice, { ...own, ahead: this.ahead, ...ferrySize, speed: 1 });
    this.heaven.move(camera.position, own.x, own.z, seconds);
    this.heaven.strike(this.isStormy ? flashAt(seconds) : null);
    // She rocks so little that her shadow only has to follow now and then.
    if (!this.isSmall && this.frames++ % 20 === 0) this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, camera);
  }

  /** Now and then a lighthouse or another ship, far enough away. It comes out of the haze and goes back into it. */
  private pass(seconds: number): void {
    const of = Math.floor(seconds / slot);
    const luck = chance(of, 1, 321);
    const kind = luck < 0.34 ? 'light' : luck < 0.72 ? 'ship' : null;
    if (this.passing && this.passing.of !== of) { this.scene.remove(this.passing.group); this.passing.model.dispose(); this.passing = null; }
    if (!kind || !this.light) return;
    if (!this.passing) {
      const model = kind === 'light' ? createLighthouse() : createCarrier({ ...plainLook.ship, model: others[Math.floor(chance(of, 4, 321) * others.length)]!, name: 'Racek', company: '', main: '#8a3b2c', second: '#e9ecee', loads: Array.from({ length: 52 }, (_, i) => ['#b3402f', '#7d8488', '#c99a2e', '#4d7f3a', '#35699c'][i % 5]!) });
      model.setLamps(this.light.lamps);
      const group = new Group();
      group.add(model.group);
      this.passing = { group, model, of };
      this.scene.add(group);
    }
    const since = seconds - of * slot;
    const side = (chance(of, 2, 321) < 0.5 ? -1 : 1) * (kind === 'light' ? 420 : 520 + 380 * chance(of, 3, 321));
    // A lighthouse stands still, and the other ship comes towards us.
    const along = (slot / 2 - since) * (kind === 'light' ? pace : pace + 7.5);
    const { ahead: [ax, az] } = this;
    const { group } = this.passing;
    group.position.set(ax * along - az * side, 0, az * along + ax * side);
    if (kind === 'ship') {
      const way: [number, number] = [-ax, -az];
      const { up, pitch, roll } = swingOf(this.waves, { x: group.position.x + ax * pace * seconds, z: group.position.z + az * pace * seconds }, way, { long: 118, wide: 18 }, seconds, 0.6);
      group.position.y = up;
      group.rotation.set(roll, Math.atan2(az, -ax), pitch, 'YZX');
    }
  }

  /** Draws some pictures and says how many milliseconds each one took until the graphics card was done. */
  measure(look: SeaLook, seconds: number): number[] {
    const gl = this.renderer.getContext();
    return Array.from({ length: 6 }, (_, i) => {
      const start = performance.now();
      this.draw(look, seconds + i * 0.02);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the card
      return performance.now() - start;
    }).slice(2); // the first ones also move everything to the card
  }

  dispose(): void {
    for (const part of this.parts) part.dispose();
    this.passing?.model.dispose();
    this.heaven.dispose();
    this.sea.dispose();
    this.sun.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
