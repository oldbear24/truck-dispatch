import {
  CircleGeometry, Color, DirectionalLight, Float32BufferAttribute, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, NeutralToneMapping, PCFShadowMap,
  type Object3D, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Raycaster, Scene, ShadowMaterial, type Texture, Vector2, Vector3, WebGLRenderer,
} from 'three';
import type { Vehicle } from '../catalogue/vehicles';
import type { Vec } from '../models/kit';
import { Model } from '../models/model';
import { type Box, cameraFor, lens, type Look, phoneLens, type Size, standFor } from './camera';
import type { View } from './photo';

/** Plain bright panels in a dark hall, for reflections in paint, glass and chrome. */
export function createReflections(renderer: WebGLRenderer): Texture {
  const hall = new Scene();
  hall.background = new Color('#56677a');
  const panels: [string, number, number, number, Vec][] = [
    ['#1a222b', 1, 60, 60, [0, -6, 0]], ['#ffffff', 3.4, 22, 5, [2, 14, 0]], ['#fff2dd', 3, 5, 10, [18, 7, 9]], ['#dbe8f8', 2.4, 5, 10, [-18, 8, 9]],
    ['#dbe8f8', 2.4, 5, 10, [16, 8, -12]], ['#e4eefc', 2, 24, 2, [2, 5, 20]], ['#e4eefc', 2, 24, 2, [2, 5, -20]],
  ];
  const shapes = panels.map(([colour, power, w, h, at]) => {
    const mesh = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(power), side: 2 }));
    mesh.position.set(...at);
    mesh.lookAt(0, 0, 0);
    hall.add(mesh);
    return mesh;
  });
  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(hall, 0.03);
  generator.dispose();
  for (const { geometry, material } of shapes) {
    geometry.dispose();
    material.dispose();
  }
  return texture;
}

/** A round dark floor that fades into the page, with a thin line around the place of the vehicle. */
function createFloor(): Mesh<CircleGeometry, MeshStandardMaterial> {
  const rings = [0, 0.4, 0.7, 0.705, 0.715, 0.72, 0.86, 1];
  const sides = 72;
  const geometry = new CircleGeometry(1, sides);
  const [position, colour, index]: [number[], number[], number[]] = [[], [], []];
  const [floor, line] = [new Color('#26323f'), new Color('#7d93aa')];
  rings.forEach((r, i) => {
    const c = i === 3 || i === 4 ? line : floor;
    const alpha = [1, 1, 0.75, 0.75, 0.75, 0.72, 0.3, 0][i]!;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      position.push(Math.cos(a) * r, 0, -Math.sin(a) * r);
      colour.push(c.r, c.g, c.b, alpha);
      if (i && s) {
        const [p, q] = [(i - 1) * (sides + 1) + s - 1, i * (sides + 1) + s - 1];
        index.push(p, q, q + 1, p, q + 1, p + 1);
      }
    }
  });
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colour, 4));
  geometry.deleteAttribute('uv');
  geometry.setIndex(index);
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 0.75, envMapIntensity: 0.5, depthWrite: false }));
  mesh.receiveShadow = true;
  mesh.renderOrder = -1;
  return mesh;
}

export interface Shown {
  look: Look;
  /** The camera comes nearer to this place. */
  focus?: Vec | null;
}

/** Draws one vehicle on a small stage. It never draws by itself: every call of `draw` makes one picture. */
export class Stage {
  readonly renderer: WebGLRenderer;
  model: Model | null = null;
  private scene = new Scene();
  private camera = new PerspectiveCamera(lens, 1, 0.5, 100);
  private sun = new DirectionalLight('#fff1dc', 3.1);
  private rim = new DirectionalLight('#a9cbff', 1.5);
  private fill = new DirectionalLight('#dfe9f5', 0.65);
  private soft = new HemisphereLight('#b9cbe0', '#39424c', 0.85);
  private floor: Mesh<CircleGeometry, MeshStandardMaterial | ShadowMaterial> = createFloor();
  private plain = this.floor.material;
  /** Only the shadow, for pictures that get another ground. */
  private shadow = new ShadowMaterial({ opacity: 0.5, depthWrite: false });
  private size: Size = { width: 1, height: 1 };

  /** Throws when the browser has no WebGL. */
  constructor(canvas: HTMLCanvasElement | undefined, isSimple = false) {
    this.renderer = new WebGLRenderer({ ...(canvas && { canvas }), antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = !isSimple;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene.environment = createReflections(this.renderer);
    this.scene.environmentIntensity = 0.75;
    const { sun, rim, fill, soft, floor } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(2048);
    sun.shadow.normalBias = 0.03;
    sun.shadow.bias = -0.0004;
    this.scene.add(sun, sun.target, rim, fill, soft, floor);
  }

  /** The box of the vehicle, which decides how the camera stands. */
  get box(): Box {
    const { min, max } = this.model!.box;
    return { min: min.toArray() as Vec, max: max.toArray() as Vec };
  }

  show(vehicle: Vehicle, trailer?: Vehicle | null): void {
    this.put(Model.of(vehicle, trailer));
  }

  put(model: Model): void {
    this.model?.dispose();
    this.model = model;
    this.scene.add(this.model.group);
    const { min, max } = this.model.box;
    const middle = new Vector3((min.x + max.x) / 2, 0, 0);
    const reach = (max.x - min.x) / 2 + 1.2;
    this.floor.position.copy(middle);
    this.floor.scale.set(reach * 1.75, 1, reach * 1.75);
    const { sun, rim, fill } = this;
    // Something as long as a boat needs a sun that stands further away.
    const far = Math.max(1, reach / 11);
    sun.position.set(middle.x + 7 * far, 14 * far, 8 * far);
    sun.target.position.copy(middle);
    rim.position.set(-12, 7, -10);
    fill.position.set(6, 4, -12);
    const { camera } = sun.shadow;
    [camera.left, camera.right, camera.bottom, camera.top, camera.near, camera.far] = [-reach, reach, -reach * 0.8, reach * 0.8, 1, 40 * far];
    camera.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** With or without the floor. The shadow always stays. */
  setFloor(isVisible: boolean): void {
    this.floor.material = isVisible ? this.plain : this.shadow;
  }

  resize({ width, height }: Size, sharpness: number): void {
    this.size = { width, height };
    this.renderer.setPixelRatio(sharpness);
    this.renderer.setSize(width, height, false);
  }

  draw({ look, focus }: Shown): void {
    this.aim({ look, focus });
    this.renderer.render(this.scene, this.camera);
  }

  /** One picture somewhere outside, in the light of that place. Afterwards everything is as before. */
  shoot(shot: View, place: Object3D, size: Size): void {
    const { scene, camera, sun, rim, fill, soft, floor, renderer, model } = this;
    const { light } = shot.place;
    const { at, target, middle } = standFor(shot, this.box, size.width / size.height);
    const lights = [sun, rim, fill, soft].map((one) => ({ one, power: one.intensity, colour: one.color.clone() }));
    const [shine, exposure] = [scene.environmentIntensity, renderer.toneMappingExposure];
    model!.setLamps(0);
    // What the place calls +Z is where the camera stands.
    const towards = Math.PI / 2 - (shot.around * Math.PI) / 180;
    place.position.set(...middle);
    place.rotation.y = towards + (shot.slant * Math.PI) / 180;
    scene.add(place);
    floor.visible = false;
    const [colour, power, from] = light.sun;
    sun.color.set(colour);
    sun.intensity = power;
    sun.position.set(...from).applyAxisAngle(new Vector3(0, 1, 0), towards).add(new Vector3(...middle));
    rim.intensity = fill.intensity = 0;
    soft.intensity = light.soft;
    scene.environmentIntensity = light.shine;
    renderer.toneMappingExposure = light.exposure;
    renderer.shadowMap.needsUpdate = true;
    this.resize(size, 1);
    camera.fov = phoneLens;
    camera.aspect = size.width / size.height;
    camera.near = 0.3;
    camera.far = 120;
    camera.position.set(...at);
    camera.lookAt(...target);
    camera.rotateZ((shot.roll * Math.PI) / 180);
    camera.setViewOffset(size.width, size.height, shot.aside[0] * size.width, shot.aside[1] * size.height, size.width, size.height);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
    camera.clearViewOffset();
    camera.fov = lens;
    renderer.toneMappingExposure = exposure;
    scene.environmentIntensity = shine;
    for (const { one, power: before, colour: old } of lights) {
      one.intensity = before;
      one.color.copy(old);
    }
    floor.visible = true;
    place.removeFromParent();
  }

  private aim({ look, focus }: Shown): void {
    const { width, height } = this.size;
    const { camera, box } = this;
    const { at, target, distance } = cameraFor(look, box, width / height, focus);
    const reach = Math.hypot(...box.max.map((v, i) => v - box.min[i]!));
    camera.aspect = width / height;
    camera.near = Math.max(0.2, distance - reach);
    camera.far = distance + reach * 2.5;
    camera.position.set(...at);
    camera.lookAt(...target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  /** Number of the part at a place in the picture, or null beside the vehicle. */
  pick(x: number, y: number): number | null {
    if (!this.model) return null;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((x / this.size.width) * 2 - 1, 1 - (y / this.size.height) * 2), this.camera);
    const [hit] = ray.intersectObject(this.model.body, false);
    return hit?.face ? this.model.body.geometry.getAttribute('care').getX(hit.face.a) : null;
  }

  /** Draws once and returns how many milliseconds it took until the graphics card was done. */
  measure(shown: Shown): number {
    const start = performance.now();
    this.draw(shown);
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the card
    return performance.now() - start;
  }

  dispose(): void {
    this.model?.dispose();
    this.floor.geometry.dispose();
    this.plain.dispose();
    this.shadow.dispose();
    this.scene.environment?.dispose();
    this.sun.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
