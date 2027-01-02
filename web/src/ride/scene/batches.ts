import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, type Material, Matrix4, Mesh, Points } from 'three';
import type { Seen } from '../camera';
import { chance } from '../path';
import { each, type Mesh as Shape, tones } from '../pieces';
import { colourOf } from '../looks';
import type { Season } from '../../yard/outside';
import { marks } from './materials';

// Many pieces of land become one mesh, and all things of a kind become another one, because each mesh costs time in every picture.
// They are filled again when the truck has moved on, in buffers that only grow.

/** A corner of a piece, from which everything in it is counted. */
export interface Corner { x: number; z: number }
/** The truck, with the height of the road under it. */
export interface Origin extends Corner { y: number }

/** What a batch needs to follow the truck: the place that its numbers are counted from. */
interface Batch { readonly mesh: Mesh | Points; base: Corner }

/** The truck is always at zero, because large numbers would make the picture tremble far away from the start. */
export function follow({ mesh, base }: Batch, origin: Origin): void {
  mesh.position.set(base.x - origin.x, -origin.y, base.z - origin.z);
}

const roomFor = (count: number) => Math.ceil(count * 1.4) + 64;

/** Land or road: triangles with a tone in each corner. */
export class Ground {
  base: Corner = { x: 0, z: 0 };
  readonly mesh: Mesh<BufferGeometry>;
  private readonly palette: Uint8Array;

  constructor(material: Material, season: Season | undefined) {
    this.mesh = new Mesh(new BufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    const [roads, built] = [new Set(['asphalt', 'shoulder', 'line', 'lane']), new Set(['steel', 'concrete', 'deck', 'gravel', 'tunnel'])];
    this.palette = new Uint8Array(tones.flatMap((tone) => {
      const { r, g, b } = new Color(colourOf(tone, season));
      return [r, g, b, tone === 'water' ? marks.water : tone === 'shoulder' ? marks.edge : roads.has(tone) ? marks.road : tone === 'light' ? marks.light : built.has(tone) ? marks.built : marks.land].map((v) => Math.round(v * 255));
    }));
  }

  /** Takes only the triangles that can be seen, if it is told what that is. */
  fill(pieces: readonly { x: number; z: number; mesh: Shape }[], base: Corner, seen?: Seen): void {
    this.base = base;
    const corners = pieces.reduce((sum, p) => sum + p.mesh.tone.length, 0);
    const count = pieces.reduce((sum, p) => sum + p.mesh.index.length, 0);
    let { geometry } = this.mesh;
    // Also without any land yet, the buffers have to be there.
    if ((geometry.getAttribute('position')?.count ?? -1) < corners || (geometry.getIndex()?.count ?? 0) < count) {
      geometry.dispose();
      geometry = this.mesh.geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(roomFor(corners) * 3), 3).setUsage(DynamicDrawUsage));
      geometry.setAttribute('color', new BufferAttribute(new Uint8Array(roomFor(corners) * 4), 4, true).setUsage(DynamicDrawUsage));
      geometry.setIndex(new BufferAttribute(new Uint32Array(roomFor(count)), 1).setUsage(DynamicDrawUsage));
    }
    const [position, color, index] = [geometry.getAttribute('position') as BufferAttribute, geometry.getAttribute('color') as BufferAttribute, geometry.getIndex()!];
    let [corner, next] = [0, 0];
    for (const { x, z, mesh } of pieces) {
      const [dx, dz] = [x - base.x, z - base.z];
      for (let i = 0; i < mesh.tone.length; i++) {
        const [from, to] = [i * 3, (corner + i) * 3];
        position.array[to] = mesh.position[from]! + dx;
        position.array[to + 1] = mesh.position[from + 1]!;
        position.array[to + 2] = mesh.position[from + 2]! + dz;
        const tone = mesh.tone[i]! * 4;
        for (let k = 0; k < 4; k++) color.array[(corner + i) * 4 + k] = this.palette[tone + k]!;
      }
      const { position: from, index: corners } = mesh;
      for (let i = 0; i < corners.length; i += 3) {
        const [a, b, c] = [corners[i]!, corners[i + 1]!, corners[i + 2]!];
        if (seen && !seen.has([x + from[a * 3]!, z + from[a * 3 + 2]!, x + from[b * 3]!, z + from[b * 3 + 2]!, x + from[c * 3]!, z + from[c * 3 + 2]!])) continue;
        index.array[next++] = a + corner;
        index.array[next++] = b + corner;
        index.array[next++] = c + corner;
      }
      corner += mesh.tone.length;
    }
    for (const [attribute, used] of [[position, corner * 3], [color, corner * 4], [index, next]] as const) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, used);
      attribute.needsUpdate = true;
    }
    geometry.setDrawRange(0, next);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}

const matrix = new Matrix4();
const colour = new Color();

/** Many things with one shape, each with its own place, size and colour. */
export class Crowd {
  base: Corner = { x: 0, z: 0 };
  mesh: InstancedMesh;
  private readonly colours: Color[];

  /** `seed` chooses other colours for the same places. A roof lies on top of its walls and has its own height. */
  constructor(shape: BufferGeometry, material: Material, colours: readonly string[], private seed = 0, private roof: ((depth: number) => number) | null = null) {
    this.mesh = this.create(shape, material, 64);
    this.colours = colours.map((c) => new Color(c));
  }

  private create(shape: BufferGeometry, material: Material, room: number): InstancedMesh {
    const mesh = new InstancedMesh(shape, material, room);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.setColorAt(0, colour);
    mesh.instanceColor!.setUsage(DynamicDrawUsage);
    // The light in the windows of a house stays the same, wherever the numbers are counted from.
    if (shape.getAttribute('along')) shape.setAttribute('shade', new InstancedBufferAttribute(new Float32Array(room), 1).setUsage(DynamicDrawUsage));
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
  }

  /** Takes only what is told to be there. */
  fill(pieces: readonly { x: number; z: number; list: Float32Array }[], base: Corner, isThere?: (x: number, z: number, turn: number, wide: number, deep: number) => boolean): void {
    this.base = base;
    const count = pieces.reduce((sum, p) => sum + p.list.length / each, 0);
    if (!count) {
      this.mesh.count = 0;
      this.mesh.visible = false;
      return;
    }
    if (count > this.mesh.instanceMatrix.count) {
      const old = this.mesh;
      this.mesh = this.create(old.geometry, old.material as Material, roomFor(count));
      this.mesh.renderOrder = old.renderOrder;
      old.parent?.add(this.mesh);
      old.removeFromParent();
      old.dispose();
    }
    const shades = this.mesh.geometry.getAttribute('shade') as InstancedBufferAttribute | undefined;
    let next = 0;
    for (const { x, z, list } of pieces) {
      for (let i = 0; i < list.length; i += each) {
        const [px, py, pz, turn, wide, high, deep, shade] = [list[i]!, list[i + 1]!, list[i + 2]!, list[i + 3]!, list[i + 4]!, list[i + 5]!, list[i + 6]!, list[i + 7]!];
        if (isThere && !isThere(px + x, pz + z, turn, wide, deep)) continue;
        const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
        const [tall, foot] = this.roof ? [this.roof(deep), py + high] : [high, py];
        matrix.set(cos * wide, 0, sin * deep, px + x - base.x, 0, tall, 0, foot, -sin * wide, 0, cos * deep, pz + z - base.z, 0, 0, 0, 1);
        this.mesh.setMatrixAt(next, matrix);
        shades?.setX(next, shade);
        // Things of the same colour still differ a little.
        colour.copy(this.colours[Math.floor(chance(shade * 9973, this.seed) * this.colours.length)]!).multiplyScalar(0.88 + 0.24 * ((shade * 7) % 1));
        this.mesh.setColorAt(next++, colour);
      }
    }
    this.mesh.count = next;
    this.mesh.visible = next > 0;
    for (const [attribute, size] of [[this.mesh.instanceMatrix, 16], [this.mesh.instanceColor!, 3], ...(shades ? [[shades, 1] as const] : [])] as const) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, next * size);
      attribute.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

/** The light around lamps, as points that always face the camera. */
export class Glow {
  base: Corner = { x: 0, z: 0 };
  readonly mesh: Points<BufferGeometry>;
  private count = 0;

  constructor(material: Material, private room = 160) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(room * 3), 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(room * 3), 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('width', new BufferAttribute(new Float32Array(room), 1).setUsage(DynamicDrawUsage));
    this.mesh = new Points(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  clear(): void {
    this.count = 0;
  }

  add(x: number, y: number, z: number, width: number, { r, g, b }: Color): void {
    if (this.count >= this.room) return;
    const { attributes } = this.mesh.geometry;
    attributes.position!.setXYZ(this.count, x, y, z);
    attributes.color!.setXYZ(this.count, r, g, b);
    attributes.width!.setX(this.count++, width);
  }

  finish(): void {
    const { geometry } = this.mesh;
    geometry.setDrawRange(0, this.count);
    for (const name of ['position', 'color', 'width']) geometry.getAttribute(name).needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}
