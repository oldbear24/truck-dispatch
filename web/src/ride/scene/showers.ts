import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, LineSegments, Points, type PointsMaterial, ShaderMaterial, Vector3 } from 'three';
import type { Vec } from '../../garage/models/kit';
import { chance } from '../path';
import { puffsAt } from '../smoke';

// Rain and snow in the air, and the water behind the wheels. The graphics card moves every drop, so they cost the processor nothing.

/** The most drops and flakes, on a large screen and on a phone. */
const counts = { large: { drops: 1300, flakes: 1500 }, small: { drops: 480, flakes: 560 } };
/** Metres around the camera that they fill. */
const [across, high] = [46, 26];

/** Where a drop is: it falls and drifts, and comes in again on the other side of the box around the camera. */
const falling = /* glsl */ `
  uniform vec3 uFall;
  uniform vec3 uMove;
  vec3 spotOf(vec3 seed) {
    vec3 box = vec3(${across.toFixed(1)}, ${high.toFixed(1)}, ${across.toFixed(1)});
    return mod(seed * box + uFall - uMove, box) - box * vec3(0.5, 0.45, 0.5);
  }
`;

export class Showers {
  readonly group = new Group();
  private readonly count;
  private readonly shared = { uFall: { value: new Vector3() }, uMove: { value: new Vector3() }, uColour: { value: new Color() }, uOpen: { value: 0 }, uSize: { value: 1 }, uStreak: { value: new Vector3(0, 0.6, 0) } };
  private rain: LineSegments<BufferGeometry, ShaderMaterial> | null = null;
  private snow: Points<BufferGeometry, ShaderMaterial> | null = null;
  private readonly fallen = { rain: new Vector3(), snow: new Vector3() };

  constructor(isSmall: boolean) {
    this.count = isSmall ? counts.small : counts.large;
  }

  private seeds(count: number, times: number): BufferGeometry {
    const [seed, end] = [new Float32Array(count * times * 3), new Float32Array(count * times)];
    for (let i = 0; i < count * times; i++) {
      const n = Math.floor(i / times);
      seed.set([chance(n, 1, 31), chance(n, 2, 31), chance(n, 3, 31)], i * 3);
      end[i] = i % times ? 1 : 0;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(seed, 3));
    geometry.setAttribute('end', new BufferAttribute(end, 1));
    return geometry;
  }

  /** They are only made when it rains or snows for the first time, so that a dry ride opens as fast as ever. */
  private makeRain(): LineSegments<BufferGeometry, ShaderMaterial> {
    const mesh = new LineSegments(this.seeds(this.count.drops, 2), new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.shared,
      vertexShader: `${falling}
        attribute float end;
        uniform vec3 uStreak;
        varying float vEnd;
        void main() {
          vec3 spot = spotOf(position);
          vEnd = (1.0 - end) * smoothstep(1.5, 6.0, length(spot.xz)) * (1.0 - smoothstep(16.0, 23.0, length(spot.xz)));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(spot + uStreak * end, 1.0);
        }`,
      fragmentShader: 'uniform vec3 uColour; uniform float uOpen; varying float vEnd; void main() { gl_FragColor = vec4(uColour, uOpen * (0.35 + 0.65 * vEnd) * 0.8);\n#include <colorspace_fragment>\n}',
    }));
    return this.show(mesh);
  }

  private makeSnow(): Points<BufferGeometry, ShaderMaterial> {
    const mesh = new Points(this.seeds(this.count.flakes, 1), new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.shared,
      vertexShader: `${falling}
        uniform float uSize;
        varying float vNear;
        void main() {
          vec3 spot = spotOf(position);
          // Each flake dances a little.
          spot.x += 0.5 * sin(uFall.y * 0.7 + position.x * 40.0);
          vec4 seen = modelViewMatrix * vec4(spot, 1.0);
          vNear = smoothstep(1.2, 4.0, -seen.z) * (1.0 - smoothstep(17.0, 23.0, length(spot.xz)));
          gl_PointSize = uSize * (0.075 + 0.075 * position.y) / max(1.0, -seen.z);
          gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: 'uniform vec3 uColour; uniform float uOpen; varying float vNear; void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(uColour, uOpen * vNear * (1.0 - smoothstep(0.3, 0.5, d)) * 0.9);\n#include <colorspace_fragment>\n}',
    }));
    return this.show(mesh);
  }

  private show<T extends LineSegments | Points>(mesh: T): T {
    mesh.frustumCulled = false;
    mesh.renderOrder = 8;
    this.group.add(mesh);
    return mesh;
  }

  /**
   * `moved` is the place of the truck in the land, and `speed` its way in a second, both in metres. `open` goes from 0 in a tunnel to 1
   * under the sky, and `colour` is the light of the sky.
   */
  update(camera: Vector3, amount: { rain: number; snowfall: number }, moved: Vector3, speed: Vector3, passed: number, open: number, colour: readonly number[], scale: number): void {
    const isWet = amount.rain > 0.02;
    const isWhite = amount.snowfall > 0.02;
    if (isWet) this.rain ??= this.makeRain();
    if (isWhite) this.snow ??= this.makeSnow();
    if (this.rain) this.rain.visible = isWet && open > 0.02;
    if (this.snow) this.snow.visible = isWhite && open > 0.02;
    if (!isWet && !isWhite) return;
    const { shared, fallen } = this;
    const by = Math.min(0.1, passed);
    // Metres in a second, with some wind
    const [rain, snow] = [[2.2, -17, 0.8], [0.9, -2.1, 0.5]] as const;
    for (const [sum, way] of [[fallen.rain, rain], [fallen.snow, snow]] as const) for (const [axis, size] of [['x', across], ['y', high], ['z', across]] as const) sum[axis] = (sum[axis] + way[axis === 'x' ? 0 : axis === 'y' ? 1 : 2] * by) % size;
    shared.uFall.value.copy(isWet ? fallen.rain : fallen.snow);
    shared.uMove.value.set((moved.x + camera.x) % across, camera.y % high, (moved.z + camera.z) % across);
    // For somebody who drives, the drops come from the front.
    shared.uStreak.value.set(speed.x - rain[0], 17, speed.z - rain[2]).multiplyScalar(0.045);
    shared.uColour.value.setRGB(...(colour.map((v) => 0.35 + 0.65 * v) as [number, number, number]), 'srgb');
    shared.uOpen.value = open * (isWet ? 0.5 + 0.5 * amount.rain : 0.6 + 0.4 * amount.snowfall);
    shared.uSize.value = scale;
    this.rain?.geometry.setDrawRange(0, 2 * Math.round(this.count.drops * amount.rain));
    this.snow?.geometry.setDrawRange(0, Math.round(this.count.flakes * amount.snowfall));
    this.group.position.copy(camera);
  }

  /** On a slow device there are fewer of them. */
  get isThere(): boolean {
    return !!(this.rain?.visible || this.snow?.visible);
  }

  dispose(): void {
    for (const mesh of [this.rain, this.snow]) {
      mesh?.geometry.dispose();
      mesh?.material.dispose();
    }
  }
}

/** The water that the wheels throw up on a wet road, and the snow on a white one. It lies on the way that the truck has driven. */
export class Spray {
  readonly mesh: Points<BufferGeometry, PointsMaterial>;
  private readonly room = puffsAt(0, 0, 1).length * 2;

  constructor(material: PointsMaterial) {
    const geometry = new BufferGeometry();
    for (const [name, size] of [['position', 3], ['color', 4], ['width', 1]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(this.room * size), size).setUsage(DynamicDrawUsage));
    this.mesh = new Points(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  /** `place` finds a point on the way: metres in front of the truck, and to its right. `back` is its rear end, and `amount` goes from 0 to 1. */
  update(place: (ahead: number, side: number) => Vec, back: number, seconds: number, speed: number, amount: number, colour: readonly number[]): void {
    const strong = amount * Math.min(1, Math.max(0, (speed - 4) / 12));
    this.mesh.visible = strong > 0.03;
    if (!this.mesh.visible) return;
    const { position, color, width } = this.mesh.geometry.attributes as Record<'position' | 'color' | 'width', BufferAttribute>;
    let i = 0;
    for (const side of [-0.85, 0.85]) for (const { behind, up, side: out, wide, thick } of puffsAt(seconds, speed, 0.5, side)) {
      const [x, y, z] = place(back + 0.8 - behind, side * (1 + 0.5 * out));
      position.setXYZ(i, x, y + 0.15 + up * 0.5, z);
      color.setXYZW(i, colour[0]!, colour[1]!, colour[2]!, thick * strong * 0.95);
      width.setX(i++, wide * 1.25);
    }
    this.mesh.geometry.setDrawRange(0, i);
    for (const attribute of [position, color, width]) attribute.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }
}
