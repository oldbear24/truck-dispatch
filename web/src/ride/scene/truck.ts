import { type BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Points, type PointsMaterial, SpotLight } from 'three';
import type { Vehicle } from '../../garage/catalogue/vehicles';
import { buildVehicle } from '../../garage/models/build';
import type { Kit } from '../../garage/models/kit';
import { Model } from '../../garage/models/model';
import { trucks } from '../../yard/plan';
import { Driver, type Person } from './driver';
import type { Motion } from '../motion';
import { type Spot, step } from '../path';
import type { Origin } from './batches';

/** Along the vehicle, in metres from the origin of its model, which is above the driven axle of a truck: the axles, and the front end. */
const axles = { truck: { drive: 0, steer: 3.36, front: 4.8 }, van: { drive: -1.4, steer: 1.45, front: 2.3 } };
/** The middle of the three axles of a trailer. */
const bogie = -5;

export const radius = 0.5;

/** Lets the shader turn all wheels, so that they need no meshes of their own. */
export function letRoll({ body, wheels, dogEars }: Model, roll: { value: number }, ears = { value: 0 }): void {
  const geometry = body.geometry as BufferGeometry;
  const middles = new Float32Array(geometry.getAttribute('position').count * 3);
  for (const { from, to, middle } of wheels) for (let i = from; i < to; i++) middles.set([middle[0], middle[1], 1], i * 3);
  if (dogEars) for (let i = dogEars.from; i < dogEars.to; i++) middles.set([dogEars.middle[0], dogEars.middle[1], 2], i * 3);
  geometry.setAttribute('wheel', new Float32BufferAttribute(middles, 3));
  const material = body.material as Mesh['material'] & { onBeforeCompile: (shader: Parameters<MeshBasicMaterial['onBeforeCompile']>[0], renderer: Parameters<MeshBasicMaterial['onBeforeCompile']>[1]) => void };
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.uRoll = roll;
    shader.uniforms.uEars = ears;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 wheel;\nuniform float uRoll;\nuniform float uEars;\nvec2 rolled(vec2 v) { float a = wheel.z > 1.5 ? uEars : uRoll, s = sin(a), c = cos(a); return vec2(c * v.x + s * v.y, c * v.y - s * v.x); }')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nif (wheel.z > 0.5) objectNormal.xy = rolled(objectNormal.xy);')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (wheel.z > 0.5) transformed.xy = wheel.xy + rolled(position.xy - wheel.xy);');
  };
}

/** The shadow comes from the simple model, because nobody sees the difference. It has no triangles in the picture itself. */
export function castShadow(model: Model, simple: Kit): Mesh<BufferGeometry, MeshBasicMaterial> {
  const mesh = new Mesh(simple.body.build(), new MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  mesh.castShadow = true;
  mesh.geometry.setDrawRange(0, 0);
  mesh.onBeforeShadow = () => mesh.geometry.setDrawRange(0, Infinity);
  mesh.onAfterShadow = () => mesh.geometry.setDrawRange(0, 0);
  model.body.castShadow = false;
  model.group.add(mesh);
  return mesh;
}

/** The vehicle on the road, with its trailer, wheels that turn and lamps. */
export class Truck {
  readonly group = new Group();
  readonly headlight = new SpotLight('#ffe2b0', 0, 95, 0.5, 0.8, 1.1);
  private readonly parts: Model[];
  private readonly shadows: Mesh<BufferGeometry, MeshBasicMaterial>[];
  private readonly roll = { value: 0 };
  /** How far the ears of the dog are lifted, in radians. */
  private readonly ears = { value: 0 };
  private readonly axles;
  /** The front end and the back end, in metres ahead of the origin. */
  readonly ends: readonly [front: number, back: number];
  /** Where the smoke of its engine comes out. */
  readonly outlets: Model['outlets'];

  private readonly driver: Driver | null = null;

  constructor(vehicle: Vehicle, trailer: Vehicle | null, person: Person | null) {
    this.axles = trucks.has(vehicle.model) ? axles.truck : axles.van;
    this.parts = [Model.of(vehicle), ...(trailer ? [Model.of(trailer, null, true)] : [])];
    const boxOf = ({ body: { geometry } }: Model) => { geometry.computeBoundingBox(); return geometry.boundingBox!; };
    this.ends = [boxOf(this.parts[0]!).max.x, boxOf(this.parts.at(-1)!).min.x];
    this.outlets = this.parts[0]!.outlets;
    for (const part of this.parts) letRoll(part, this.roll, this.ears);
    const { cockpit, group } = this.parts[0]!;
    if (person && cockpit) group.add((this.driver = new Driver(person, cockpit)).group);
    this.shadows = [vehicle, ...(trailer ? [trailer] : [])].map((v, i) => castShadow(this.parts[i]!, buildVehicle(v, null, true, i > 0)));
    this.group.add(...this.parts.map((p) => p.group));
    const { front } = this.axles;
    this.headlight.position.set(front - 0.1, 1.15, 0);
    this.headlight.target.position.set(front + 40, -1.5, 0.6);
    this.parts[0]!.group.add(this.headlight, this.headlight.target);
  }

  /** Puts it on its way. `spotOf` gives the way of the truck and `heightAt` the height of the road at a sample, and X and Z are counted from `origin`. */
  put(spotOf: (at: number) => Spot, { at, speed }: Motion, origin: Origin, heightAt: (at: number) => number, seconds: number): void {
    const { drive, steer } = this.axles;
    const place = (metres: number) => {
      const spot = spotOf(at + metres / step);
      return { x: spot.x - origin.x, z: spot.z - origin.z, y: heightAt(at + metres / step) - origin.y };
    };
    const plate = place(drive);
    this.parts.forEach(({ group }, i) => {
      // Each part looks from its rear axle to the one in front of it.
      const [from, to] = i ? [place(bogie), plate] : [plate, place(steer)];
      const long = Math.hypot(to.x - from.x, to.z - from.z);
      const turn = Math.atan2(from.z - to.z, to.x - from.x);
      const tilt = Math.atan2(to.y - from.y, long);
      // Every road has some bumps, and a running engine shakes only a little.
      const sway = (0.08 + 0.92 * Math.min(1, speed / 6)) * 0.0035 * (Math.sin(seconds * 2.1 + i * 1.7) + 0.57 * Math.sin(seconds * 5.3 + i));
      group.position.set(plate.x - Math.cos(turn) * drive, plate.y - (i ? 0 : drive * Math.tan(tilt)), plate.z + Math.sin(turn) * drive);
      group.rotation.set(sway, turn, tilt, 'YZX');
    });
    this.driver?.move(seconds);
    const wind = Math.min(1, speed / 14);
    this.ears.value = wind * (1.2 + 0.2 * Math.sin(seconds * 19) + 0.09 * Math.sin(seconds * 31));
    this.roll.value = ((at * step) / radius) % (Math.PI * 2);
  }

  /** Whether somebody sits at the wheel now. */
  setDriver(isIn: boolean): void {
    if (this.driver) this.driver.group.visible = isIn;
  }

  /** `glow` turns metres into the size of points for the lens of the camera. */
  setLamps(amount: number, glow: number): void {
    for (const part of this.parts) {
      part.setLamps(amount);
      for (const shape of part.group.children) if (shape instanceof Points) (shape.material as PointsMaterial).size = glow;
    }
    this.headlight.intensity = 520 * amount;
    this.driver?.setLamps(amount);
  }

  dispose(): void {
    for (const part of this.parts) part.dispose();
    for (const { geometry, material } of this.shadows) {
      geometry.dispose();
      material.dispose();
    }
    this.driver?.dispose();
    this.headlight.dispose();
  }
}

export const lampColours = { head: new Color('#fff0cf'), tail: new Color('#ff3322') };
