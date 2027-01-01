import { AmbientLight, type BufferGeometry, DataTexture, DirectionalLight, LinearFilter, SRGBColorSpace, type Group, HemisphereLight, Mesh, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { drawShape } from '../../garage/view/flat';
import { sharpness } from '../../garage/view/device';
import { cameraAt, type Frame, lens, project, type Size, type Vec } from '../../yard/framing';
import { freeShapes } from '../../yard/models/kit';
import { freeMaterials, setGround, setLamps, setWeather } from '../../yard/models/materials';
import type { Daylight } from '../daylight';
import type { HomeLook, Memories } from '../decor/catalogue';
import { createFlat } from '../models/flat';
import { type Boxes, boxesOf } from '../models/parts';

import { flat } from '../size';

export { type Boxes, boxesOf };
/** The lamps are always on a little, and they are all the light when it is dark outside. */
const lampsAt = (day: number) => 1 - 0.65 * day;

/** The flat in 3D. Nothing moves in it, so it draws only when something has changed. */
export class FlatScene {
  readonly canvas = document.createElement('canvas');
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(lens, 1, 0.5, 200);
  private sun = new DirectionalLight('#fff3dd', 2.6);
  private soft = new HemisphereLight('#dcebf5', '#8a8f80', 1.5);
  /** The same as .flat-view has, from below to above. The light around the lamps needs something behind it. */
  private behind = new DataTexture(new Uint8Array([0x18, 0x22, 0x2d, 255, 0x2c, 0x3a, 0x48, 255]), 1, 2);
  private model: Group | null = null;
  private size: Size = { width: 0, height: 0 };

  /** Throws when the browser has no WebGL. */
  constructor(private level: 'full' | 'light', onLost: () => void) {
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.canvas.addEventListener('webglcontextlost', onLost, { once: true });
    Object.assign(this.behind, { colorSpace: SRGBColorSpace, magFilter: LinearFilter, minFilter: LinearFilter, needsUpdate: true });
    const { sun } = this;
    // From the front and above, so that the walls throw no shadow into the rooms.
    const wide = flat.living + flat.wall + flat.bedroom;
    sun.position.set(wide * 0.72, 9, 8);
    sun.target.position.set(wide / 2, 0, -flat.deep / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(level === 'full' ? 2048 : 1024);
    sun.shadow.normalBias = 0.02;
    sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 6, bottom: -6, near: 1, far: 30 });
    this.scene.background = this.behind;
    this.scene.add(sun, sun.target, this.soft, new AmbientLight('#ffffff', 0.35));
    // The yard has the same materials, with its own weather.
    setWeather(0, 0, [0.5, 0.6, 0.7]);
    setGround(null);
  }

  furnish(look: HomeLook, memories: Memories, { sky, day }: Daylight): void {
    // One still sees everything at night, only warmer and not so bright.
    this.sun.intensity = 1.35 + 1.25 * day;
    this.soft.intensity = 0.85 + 0.65 * day;
    setLamps(lampsAt(day));
    if (this.model) { this.scene.remove(this.model); freeShapes(this.model); }
    this.model = createFlat(look, memories, sky);
    this.model.traverse((part) => { if (part instanceof Mesh) part.receiveShadow = true; });
    this.scene.add(this.model);
    this.renderer.shadowMap.needsUpdate = true;
  }

  draw(frame: Frame, size: Size): void {
    const { camera, renderer } = this;
    if (size.width !== this.size.width || size.height !== this.size.height) {
      this.size = size;
      renderer.setPixelRatio(sharpness(size, devicePixelRatio, this.level));
      renderer.setSize(size.width, size.height);
    }
    camera.position.set(...cameraAt(frame));
    camera.lookAt(...frame.target);
    camera.aspect = size.width / size.height;
    camera.setViewOffset(size.width, size.height, -frame.shift[0], -frame.shift[1], size.width, size.height);
    renderer.render(this.scene, camera);
  }

  /** Draws a few times and returns how many milliseconds each picture took until the graphics card was done. */
  measure(frame: Frame, size: Size): number[] {
    const gl = this.renderer.getContext();
    return Array.from({ length: 5 }, () => {
      const start = performance.now();
      this.draw(frame, size);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the card
      return performance.now() - start;
    }).slice(1); // the first one also moves the model to the card
  }

  dispose(): void {
    if (this.model) freeShapes(this.model);
    this.sun.dispose();
    this.behind.dispose();
    freeMaterials();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}

/** The flat for a device that cannot draw it in 3D. It is made once for each look, and then drawn from every side. */
export function shapeOf(look: HomeLook, memories: Memories, { sky }: Daylight): BufferGeometry {
  const group = createFlat(look, memories, sky);
  let shape: BufferGeometry | undefined;
  group.traverse((part) => { if (part instanceof Mesh && part.geometry.getAttribute('glow')) shape ??= part.geometry; });
  return shape!;
}
const mostPoints = 700_000;
/** Paints it without the graphics card. */
export function paintShape(canvas: HTMLCanvasElement, shape: BufferGeometry, frame: Frame, size: Size, day: number): void {
  const sharp = Math.min(devicePixelRatio, 2, Math.sqrt(mostPoints / (size.width * size.height)));
  const large = { width: Math.round(size.width * sharp), height: Math.round(size.height * sharp) };
  const at = cameraAt(frame);
  const ahead = frame.target.map((v, i) => v - at[i]!) as Vec;
  const far = Math.hypot(...ahead);
  const pixels = drawShape(shape, {
    spot: (p) => {
      const [x, y] = project(frame, size, p);
      return [x * sharp, y * sharp, p.reduce((sum, v, i) => sum + ((v - at[i]!) * ahead[i]!) / far, 0)];
    },
    towards: (p) => { const to = at.map((v, i) => v - p[i]!); const l = Math.hypot(...to); return to.map((v) => v / l) as Vec; },
    lamps: lampsAt(day),
  }, large);
  Object.assign(canvas, large);
  canvas.getContext('2d')!.putImageData(new ImageData(pixels, large.width, large.height), 0, 0);
}
