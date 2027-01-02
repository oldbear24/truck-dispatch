import { Color, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, PlaneGeometry, Quaternion, ShaderMaterial, Vector2, Vector3 } from 'three';
import { chance } from '../ride/path';
import { cloudShape, puffs } from '../ride/scene/heaven';
import { coverOf, type Sky } from '../sky/sky';

// The clouds that a plane flies through. Who sits in a train sees them from below, as a part of the sky, and so does a plane until it is in them.
// A plane flies lower here than in real life, so that one still sees the land. The clouds are lower for the same reason.

/** Metres above the land: the cover with gaps, the one that rains, and where the white heaps begin. */
const heights = { stratocumulus: [620, 790], stratus: [820, 1100] } as const;
const heapsAt = 560;
/** Metres around the cover in which one sees less and less. */
const mist = 130;
const field = 15_000;

export interface Deck { from: number; to: number; cover: number; isGrey: boolean }
/** The cover over the land, or null if there is none that one could fly through. */
export function deckOf(sky: Sky): Deck | null {
  const [low, wet] = [coverOf(sky, 'stratocumulus'), coverOf(sky, 'stratus')];
  const kind = wet > low ? 'stratus' : 'stratocumulus';
  const cover = Math.max(low, wet);
  // Fog lies on the land, and is not something to fly through.
  if (cover < 0.25 || sky.layers.find((l) => l.kind === kind)!.base < 50) return null;
  return { from: heights[kind][0], to: heights[kind][1], cover, isGrey: kind === 'stratus' };
}
/** How much one is in the cover: 0 outside, 1 in its middle. It is thinner where there are many gaps. */
export function mistAt(deck: Deck | null, high: number): number {
  if (!deck) return 0;
  const out = Math.max(deck.from - high, high - deck.to, 0);
  return Math.max(0, 1 - out / mist) * Math.min(1, deck.cover * 1.1);
}
export const isAbove = (deck: Deck | null, high: number): boolean => deck !== null && high > (deck.from + deck.to) / 2;

const sheets = 3;
export class Clouds {
  readonly group = new Group();
  private cover: Mesh<PlaneGeometry, ShaderMaterial>[];
  private heaps: InstancedMesh;
  private white = new MeshLambertMaterial({ color: '#ffffff', emissive: '#8d99a6', flatShading: true });
  private settled = { x: Infinity, z: 0, cover: -1 };

  constructor(isSmall: boolean) {
    const shape = new PlaneGeometry(field * 2, field * 2).rotateX(-Math.PI / 2);
    this.cover = Array.from({ length: isSmall ? 1 : sheets }, (_, i) => {
      const material = new ShaderMaterial({
        transparent: true, depthWrite: false, side: DoubleSide,
        uniforms: { uAt: { value: new Vector3() }, uEdge: { value: 1 }, uWhite: { value: new Color('#ffffff') }, uGrey: { value: new Color('#a9b4bf') }, uAir: { value: new Color('#cfe0ee') }, uRise: { value: i / sheets }, uBelow: { value: 0 }, uSun: { value: new Vector2(1, 0) } },
        vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform vec3 uAt;
          uniform float uEdge;
          uniform vec3 uWhite;
          uniform vec3 uGrey;
          uniform vec3 uAir;
          uniform float uRise; // how high in the cover this layer is
          uniform float uBelow;
          uniform vec2 uSun; // from where the light comes, in the plane of the land
          varying vec3 vAt;
          ${puffs}
          float heap(vec2 p) { return puffs(p) * 0.78 + puffs(p * 0.31 + 5.0) * 0.22; }
          void main() {
            float far = length(vAt.xz) / ${field.toFixed(1)};
            vec2 p = (vAt.xz + uAt.xz) / 1150.0;
            float thick = heap(p);
            // The higher the layer, the less of it is left: only the tops of the heaps.
            float covered = smoothstep(uEdge + uRise * 0.16, uEdge + 0.1 + uRise * 0.2, thick);
            // The side of a heap that looks at the sun is bright, and the other one and the gaps between them are in the shade.
            float side = clamp(0.5 + (thick - heap(p + uSun * 0.16)) * 3.4, 0.0, 1.0);
            float lit = clamp(side * 0.85 + 0.35 * smoothstep(uEdge + 0.05, uEdge + 0.45, thick) - 0.12, 0.0, 1.0);
            vec3 shade = mix(uGrey, vec3(0.62, 0.71, 0.84) * uWhite, 0.55);
            vec3 colour = mix(mix(shade, uWhite, lit), uGrey, uBelow * 0.8);
            float there = covered * (1.0 - smoothstep(0.55, 1.0, far));
            if (there < 0.01) discard;
            gl_FragColor = vec4(mix(colour, uAir, smoothstep(0.12, 0.8, far)), there * mix(0.94, 0.8, uRise));
            #include <colorspace_fragment>
          }`,
      });
      const mesh = new Mesh(shape, material);
      mesh.renderOrder = 20 + i;
      mesh.frustumCulled = false;
      return mesh;
    });
    this.heaps = new InstancedMesh(cloudShape(), this.white, isSmall ? 30 : 80);
    this.heaps.frustumCulled = false;
    this.group.add(this.heaps, ...this.cover);
    this.group.visible = false;
  }

  /**
   * `eye` is the camera in the scene, `at` its place in the whole land, and `level` how high the land below is. `gone` is how far the wind has
   * taken the clouds. Returns how much mist is around the eye.
   */
  step(sky: Sky, eye: Vector3, at: { x: number; z: number }, level: number, gone: { x: number; z: number }, light: { white: Color; grey: Color; air: Color; from: Vector3 }): number {
    const deck = deckOf(sky);
    const high = eye.y - level;
    const isOver = isAbove(deck, high);
    for (const [i, { material, position }] of this.cover.entries()) {
      this.cover[i]!.visible = deck !== null;
      if (!deck) continue;
      // From above, the lowest layer comes first, and from below the highest one.
      this.cover[i]!.renderOrder = 20 + (isOver ? i : -i);
      position.set(eye.x, level + deck.from + ((deck.to - deck.from) * i) / sheets, eye.z);
      const u = material.uniforms;
      (u.uAt!.value as Vector3).set(at.x - gone.x * 3, 0, at.z - gone.z * 3);
      u.uEdge!.value = (1 - deck.cover) * 0.66 + 0.14;
      u.uBelow!.value = isOver ? 0 : 1;
      (u.uSun!.value as Vector2).set(light.from.x, light.from.z).normalize();
      (u.uWhite!.value as Color).copy(light.white);
      (u.uGrey!.value as Color).copy(light.grey);
      (u.uAir!.value as Color).copy(light.air);
    }
    this.place(coverOf(sky, 'cumulus'), eye, at, level, gone);
    return mistAt(deck, high);
  }

  private place(cover: number, eye: Vector3, at: { x: number; z: number }, level: number, gone: { x: number; z: number }): void {
    const { heaps, settled } = this;
    heaps.visible = cover > 0.02;
    if (!heaps.visible) return;
    heaps.position.set(eye.x - (at.x - settled.x), 0, eye.z - (at.z - settled.z));
    if (Math.hypot(at.x - settled.x, at.z - settled.z) < 250 && Math.abs(cover - settled.cover) < 0.01) return;
    this.settled = { x: at.x, z: at.z, cover };
    heaps.position.set(eye.x, 0, eye.z);
    const all = heaps.instanceMatrix.count;
    const wrap = (v: number) => (((v % field) + field) % field) - field / 2;
    const inside = (v: number) => Math.max(0, Math.min(1, v));
    for (let i = 0; i < all; i++) {
      const [x, z] = [wrap(chance(i, 1, 57) * field + gone.x * 3 - at.x), wrap(chance(i, 2, 57) * field + gone.z * 3 - at.z)];
      const size = (420 + 760 * chance(i, 3, 57) ** 2) * inside(cover * 2 * all - i) * inside((field / 2 - Math.hypot(x, z)) / 900);
      spot.set(x, level + heapsAt + 40 * chance(i, 4, 57), z);
      heaps.setMatrixAt(i, matrix.compose(spot, turn.setFromAxisAngle(up, chance(i, 5, 57) * 6.28), scale.set(size, size * 0.62, size * 0.8)));
    }
    heaps.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.cover[0]!.geometry.dispose();
    for (const { material } of this.cover) material.dispose();
    this.heaps.geometry.dispose();
    this.heaps.dispose();
    this.white.dispose();
  }
}
const [matrix, spot, scale, turn, up] = [new Matrix4(), new Vector3(), new Vector3(), new Quaternion(), new Vector3(0, 1, 0)];
