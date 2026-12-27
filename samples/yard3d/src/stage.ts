import {
  DirectionalLight, Fog, type Group, HemisphereLight, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, PointLight, Raycaster, Scene, Vector2,
  Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createReflections, createSky } from './environment';
import type { Light } from './light';
import { setLamps } from './models/materials';
import { fitDistance, highest, lowest, placeAround, type View } from './view';

const fieldOfView = 32;

/** The 3D picture: camera, light and drawing. It draws only when something changed. */
export class Stage {
  readonly scene = new Scene();
  onDraw?: (calls: number, triangles: number) => void;

  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(fieldOfView, 1, 0.5, 1300);
  private controls: OrbitControls;
  private sun = new DirectionalLight();
  private soft = new HemisphereLight();
  private lamps = [new PointLight('#ffdba6', 0, 60), new PointLight('#ffdba6', 0, 60)];
  private sky = createSky();
  private fog = new Fog('#000');
  private view!: View;
  private light!: Light;
  private pending = 0;
  private covered = { left: 0, bottom: 0 };
  private resizer: ResizeObserver;

  /** Throws when the browser has no WebGL. */
  constructor(private canvas: HTMLCanvasElement, calm: boolean) {
    const phone = matchMedia('(pointer: coarse)').matches;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, phone ? 1.75 : 2));
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(phone ? 1024 : 2048);
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.bias = -0.0004;
    this.scene.fog = this.fog;
    this.scene.environment = createReflections(this.renderer);
    this.scene.add(this.sky.mesh, this.sun, this.sun.target, this.soft, ...this.lamps);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = !calm;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.minPolarAngle = ((90 - highest) * Math.PI) / 180;
    this.controls.addEventListener('change', () => this.redraw());
    this.controls.addEventListener('start', () => this.stopGliding());
    canvas.addEventListener('keydown', (event) => this.onKey(event));
    canvas.addEventListener('webglcontextrestored', () => this.refresh());

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(canvas);
  }

  /** Asks for a new picture. Several calls before the next frame make one picture. */
  redraw(): void {
    this.pending ||= requestAnimationFrame(() => {
      this.pending = 0;
      // Zooming in can make the lowest angle steeper, so the second round corrects the camera again.
      for (let round = 0; round < 2; round++) {
        this.controls.maxPolarAngle = ((90 - lowest(this.view, this.controls.getDistance())) * Math.PI) / 180;
        this.controls.update();
      }
      this.renderer.render(this.scene, this.camera);
      this.onDraw?.(this.renderer.info.render.calls, this.renderer.info.render.triangles);
    });
  }

  /** For changed models: draws the shadows again too. */
  refresh(): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.redraw();
  }

  show(view: View): void {
    this.view = view;
    const { controls, sun } = this;
    controls.minDistance = view.nearest;
    controls.maxDistance = view.farthest;
    controls.enablePan = view.reach > 0;
    controls.maxTargetRadius = view.reach;
    controls.cursor.set(...view.target);
    const camera = sun.shadow.camera;
    camera.left = camera.bottom = -view.shadow;
    camera.right = camera.top = view.shadow;
    camera.near = 1;
    camera.far = 160 + view.shadow;
    camera.updateProjectionMatrix();
    [this.fog.near, this.fog.far] = view.fog;
    // The nearer the first visible point, the less exact the depth far away, and flat things start to flicker.
    this.camera.near = view.nearest / 14;
    this.camera.updateProjectionMatrix();
    this.lamps.forEach((lamp, i) => lamp.position.set(...view.lamps[i]!.at));
    this.reset();
    if (this.light) this.shine(this.light);
  }

  /** Brings the camera back to the first look at this view. */
  reset(): void {
    const { target, radius, around, above, nearest, farthest } = this.view;
    const distance = Math.min(farthest, Math.max(nearest, fitDistance(radius, fieldOfView, this.shape())));
    this.stopGliding();
    this.controls.target.set(...target);
    this.camera.position.set(...placeAround(target, around, above, distance));
    this.redraw();
  }

  /**
   * Forgets the rest of the last movement. Pictures stop when the camera reaches a limit, so without this the rest
   * would only show with the next picture.
   */
  private stopGliding(): void {
    const gliding = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = gliding;
  }

  zoom(factor: number): void {
    this.stopGliding();
    const { target } = this.controls;
    const arm = this.camera.position.clone().sub(target);
    arm.setLength(Math.min(this.view.farthest, Math.max(this.view.nearest, arm.length() * factor)));
    this.camera.position.copy(target).add(arm);
    this.redraw();
  }

  private turn(around: number, above: number): void {
    this.stopGliding();
    const { target } = this.controls;
    const arm = this.camera.position.clone().sub(target);
    const now = { around: Math.atan2(arm.z, arm.x), above: Math.asin(arm.y / arm.length()) };
    const degrees = 180 / Math.PI;
    const height = Math.min(highest, Math.max(lowest(this.view, arm.length()), now.above * degrees + above));
    this.camera.position.set(...placeAround([target.x, target.y, target.z], now.around * degrees + around, height, arm.length()));
    this.redraw();
  }

  private onKey(event: KeyboardEvent): void {
    const actions: Record<string, () => void> = {
      ArrowLeft: () => this.turn(8, 0),
      ArrowRight: () => this.turn(-8, 0),
      ArrowUp: () => this.turn(0, 5),
      ArrowDown: () => this.turn(0, -5),
      '+': () => this.zoom(0.88),
      '=': () => this.zoom(0.88),
      '-': () => this.zoom(1.14),
      Home: () => this.reset(),
    };
    const action = actions[event.key];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    action();
  }

  shine(light: Light): void {
    this.light = light;
    const centre = new Vector3(...this.view.target);
    this.sun.position.set(...light.from).multiplyScalar(80 + this.view.shadow / 2).add(centre);
    this.sun.target.position.copy(centre);
    this.sun.color.setRGB(...light.sun, 'srgb');
    this.sun.intensity = light.sunPower;
    this.soft.color.setRGB(...light.above, 'srgb');
    this.soft.groundColor.setRGB(...light.below, 'srgb');
    this.soft.intensity = light.softPower;
    this.scene.environmentIntensity = 0.1 + 0.42 * (1 - light.lamps);
    this.sky.paint(light);
    this.fog.color.setRGB(...light.horizon, 'srgb');
    this.lamps.forEach((lamp, i) => (lamp.intensity = this.view.lamps[i]!.power * light.lamps));
    setLamps(light.lamps);
    this.refresh();
  }

  /** Finds the named part under the pointer. */
  pick(x: number, y: number, parts: Group[]): Group | undefined {
    const box = this.canvas.getBoundingClientRect();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2), this.camera);
    const [hit] = ray.intersectObjects(parts, true);
    let part = hit?.object ?? null;
    while (part && !parts.includes(part as Group)) part = part.parent;
    return (part as Group | null) ?? undefined;
  }

  /** Keeps the middle of the picture beside a panel that lies over it. */
  cover(left: number, bottom: number): void {
    this.covered = { left, bottom };
    this.resize();
  }

  private shape(): number {
    return (this.canvas.clientWidth - this.covered.left) / Math.max(1, this.canvas.clientHeight - this.covered.bottom);
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, -this.covered.left / 2, this.covered.bottom / 2, w, h);
    if (this.view) this.redraw();
  }

  dispose(): void {
    cancelAnimationFrame(this.pending);
    this.resizer.disconnect();
    this.controls.dispose();
    this.scene.environment?.dispose();
    this.sky.mesh.geometry.dispose();
    this.renderer.dispose();
  }
}
