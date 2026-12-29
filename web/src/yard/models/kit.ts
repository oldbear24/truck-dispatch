import {
  Box3, BoxGeometry, type BufferAttribute, BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, IcosahedronGeometry, type InterleavedBufferAttribute, LatheGeometry, LineSegments, Matrix4,
  Mesh, type Object3D, Points, Shape, Uint8BufferAttribute, Vector2, Vector3,
} from 'three';
import { halo, pool, solid } from './materials';

/** Metres. X points forward, Y up. */
export type Vec = [number, number, number];
export type Point = [number, number];

/** How a surface looks, each value from 0 to 1. */
export interface Look {
  gloss?: number;
  metal?: number;
  /** How much dirt stays on it when the model is worn. 1 if it is missing. */
  dirt?: number;
  /** How easily rust shows on it when the model is worn. */
  rust?: number;
  /** Neither snow nor rain reaches it. Only for models without wear. */
  isDry?: boolean;
  /** Something else is around it or above it, so its own shadow does not show. */
  isInside?: boolean;
  /** Colour of the light it gives when the lamps are on. */
  glow?: string;
  glowPower?: number;
}

const colours = new Map<string, Vec>();
/** Colour as the renderer needs it (linear light). */
function linear(css: string): Vec {
  let c = colours.get(css);
  if (!c) colours.set(css, (c = new Color(css).toArray() as Vec));
  return c;
}

/** Mixes two colours, for shades of a paint. */
export const blend = (a: string, b: string, t: number) => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;

/** Collects parts and joins them into one mesh, plus the light around its lamps. */
export class Builder {
  private position: number[] = [];
  private normal: number[] = [];
  private color: number[] = [];
  private surface: number[] = [];
  private glow: number[] = [];
  /**
   * The corners of all triangles, in three groups. The picture needs the first two and shadows the last two: small and flat things throw
   * no shadow that anybody sees, and nobody looks from below.
   */
  private small: number[] = [];
  private large: number[] = [];
  private below: number[] = [];
  private halos: { at: Vector3; size: number; colour: Vec }[] = [];
  private pools: { corners: Vector3[]; colour: Vec }[] = [];
  private matrix = new Matrix4();
  private warp?: (p: Vector3) => void;
  private unfinished: { top: number; bare: number } | null = null;

  /** `wear` goes from 0 for clean and new to 1 for dirty and rusty. A dry model has no snow on it. */
  constructor(private wear = 0, private isDry = false) {}

  /** True inside `raw`, where nothing stands around yet. */
  get isRaw(): boolean {
    return this.unfinished !== null;
  }

  /** Builds parts as they look before they are finished: only up to some height, without light, and in the colour of concrete. `bare` says how much of it, from 0 to 1. */
  raw(top: number, bare: number, build: () => void): this {
    this.unfinished = { top, bare };
    build();
    this.unfinished = null;
    return this;
  }

  /** How many corners there are so far. */
  get corners(): number {
    return this.position.length / 3;
  }

  add(geometry: BufferGeometry, colour: string, look: Look = {}): this {
    geometry.applyMatrix4(this.matrix);
    const position = geometry.getAttribute('position');
    if (this.warp) {
      const p = new Vector3();
      for (let i = 0; i < position.count; i++) {
        this.warp(p.fromBufferAttribute(position, i));
        position.setXYZ(i, p.x, p.y, p.z);
      }
    }
    if (this.unfinished) {
      const { top, bare } = this.unfinished;
      const ys = Array.from({ length: position.count }, (_, i) => position.getY(i));
      if (Math.min(...ys) > top - 0.05) {
        geometry.dispose();
        return this;
      }
      ys.forEach((y, i) => position.setY(i, Math.min(y, top)));
      colour = blend(colour, '#b5aa9a', bare);
      look = { gloss: 0.12 };
    }
    const normal = geometry.getAttribute('normal');
    const start = this.corners;
    const c = linear(colour);
    const g = linear(look.glow ?? '#000000');
    const surface = [look.gloss ?? 0.15, look.metal ?? 0, this.wear * (look.dirt ?? 1), this.wear ? this.wear * (look.rust ?? 0) : Number(this.isDry || look.isDry || false)].map((v) => Math.round(v * 255));
    const glow = [...g, look.glow ? (look.glowPower ?? 1) : 0].map((v) => Math.round(v * 255));
    for (let i = 0; i < position.count; i++) {
      this.position.push(position.getX(i), position.getY(i), position.getZ(i));
      this.normal.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      this.color.push(...c);
      this.surface.push(...surface);
      this.glow.push(...glow);
    }
    const index = geometry.getIndex();
    const count = index?.count ?? position.count;
    const seen = !look.isInside && castsShadow(position) ? this.large : this.small;
    for (let i = 0; i < count; i += 3) {
      const corners = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
      const isBelow = corners.every((c) => normal.getY(c) < -0.95);
      if (isBelow && seen === this.small) continue;
      (isBelow ? this.below : seen).push(...corners.map((c) => start + c));
    }
    geometry.dispose();
    return this;
  }

  /** A plain box. `at` is the middle of its bottom, as for all parts here. */
  box([x, y, z]: Vec, at: Vec, colour: string, look?: Look, turn: Partial<Turn> = {}): this {
    return this.add(put(new BoxGeometry(x, y, z), [at[0], at[1] + y / 2, at[2]], turn), colour, look);
  }

  /** A box with cut edges, which catch the light and look friendlier. */
  block([x, y, z]: Vec, at: Vec, colour: string, look?: Look, cut = 0.06, turn: Partial<Turn> = {}): this {
    const [w, h] = [x / 2, y / 2];
    const outline: Point[] = [[-w + cut, -h], [w - cut, -h], [w, -h + cut], [w, h - cut], [w - cut, h], [-w + cut, h], [-w, h - cut], [-w, -h + cut]];
    return this.add(put(extrude(outline, z, cut), [at[0], at[1] + h, at[2]], turn), colour, look);
  }

  /** A side view with straight sides, `width` metres wide and centred on `z`. */
  profile(outline: Point[], width: number, colour: string, look?: Look, cut = 0, z = 0): this {
    return this.add(extrude(outline, width, cut).translate(0, 0, z), colour, look);
  }

  /** A round part. Lies along X or Z, or stands along Y. */
  rod(radius: number, length: number, at: Vec, axis: 'x' | 'y' | 'z', colour: string, look?: Look, sides = 12, topRadius = radius): this {
    const geometry = new CylinderGeometry(topRadius, radius, length, sides);
    if (axis === 'x') geometry.rotateZ(-Math.PI / 2);
    if (axis === 'z') geometry.rotateX(Math.PI / 2);
    return this.add(geometry.translate(...at), colour, look);
  }

  /** A rough ball with flat faces, for trees and bushes. `at` is its middle. */
  ball([x, y, z]: Vec, at: Vec, colour: string, look?: Look, turn = 0): this {
    const geometry = new IcosahedronGeometry(0.5, 1).scale(x, y, z);
    geometry.computeVertexNormals();
    return this.add(put(geometry, at, { y: turn }), colour, look);
  }

  /** A straight bar between two points. */
  bar(from: Vec, to: Vec, thickness: number, colour: string, look?: Look): this {
    const [a, b] = [new Vector3(...from), new Vector3(...to)];
    const geometry = new BoxGeometry(thickness, thickness, a.distanceTo(b));
    const middle = a.clone().add(b).multiplyScalar(0.5);
    const up = Math.abs(b.y - a.y) > 0.99 * a.distanceTo(b) ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    return this.add(geometry.applyMatrix4(new Matrix4().lookAt(a, b, up)).translate(...middle.toArray()), colour, look);
  }

  /** The glow around a lamp and, with `ground`, its light on the floor. */
  lamp(at: Vec, size: number, colour: string): this {
    if (this.unfinished) return this;
    this.halos.push({ at: new Vector3(...at).applyMatrix4(this.matrix), size, colour: linear(colour) });
    return this;
  }

  lightOnGround([x, z]: Point, [w, d]: Point, colour: string, power = 1, y = 0.03): this {
    if (this.unfinished) return this;
    const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([sx, sz]) => new Vector3(x + (sx! * w) / 2, y, z + (sz! * d) / 2).applyMatrix4(this.matrix));
    this.pools.push({ corners, colour: linear(colour).map((v) => v * power) as Vec });
    return this;
  }

  /** Builds parts in their own place, moved and turned (in degrees) as one. */
  place(at: Vec, turn: Partial<Turn>, build: () => void): this {
    const before = this.matrix.clone();
    this.matrix.multiply(turnMatrix(turn).setPosition(...at));
    build();
    this.matrix.copy(before);
    return this;
  }

  /** Moves every corner of the parts built inside, for tapered shapes. */
  shaped(warp: (p: Vector3) => void, build: () => void): this {
    this.warp = warp;
    build();
    this.warp = undefined;
    return this;
  }

  build(): Group {
    const group = new Group();
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('surface', new Uint8BufferAttribute(this.surface, 4, true));
    geometry.setAttribute('glow', new Uint8BufferAttribute(this.glow, 4, true));
    const [small, large, below] = [this.small.length, this.large.length, this.below.length];
    geometry.setIndex([...this.small, ...this.large, ...this.below]);
    geometry.setDrawRange(0, small + large);
    const mesh = new Mesh(geometry, solid);
    mesh.onBeforeShadow = () => geometry.setDrawRange(small, large + below);
    mesh.onAfterShadow = () => geometry.setDrawRange(0, small + large);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (this.halos.length) group.add(this.buildHalos());
    if (this.pools.length) group.add(this.buildPools());
    return group;
  }

  private buildHalos(): Points {
    const geometry = new BufferGeometry().setFromPoints(this.halos.map((h) => h.at));
    geometry.setAttribute('color', new Float32BufferAttribute(this.halos.flatMap((h) => h.colour), 3));
    geometry.setAttribute('width', new Float32BufferAttribute(this.halos.map((h) => h.size), 1));
    const points = new Points(geometry, halo);
    points.renderOrder = 2;
    return points;
  }

  private buildPools(): Mesh {
    const geometry = new BufferGeometry().setFromPoints(this.pools.flatMap((p) => p.corners));
    geometry.setAttribute('color', new Float32BufferAttribute(this.pools.flatMap((p) => [p.colour, p.colour, p.colour, p.colour].flat()), 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(this.pools.flatMap(() => [0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geometry.setIndex(this.pools.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner)));
    const mesh = new Mesh(geometry, pool);
    mesh.renderOrder = 1;
    return mesh;
  }
}

/** Windows, lines on the ground and thin bars are left out, because their shadows are too small to see. */
function castsShadow(position: BufferAttribute | InterleavedBufferAttribute): boolean {
  const { min, max } = new Box3().setFromBufferAttribute(position as BufferAttribute);
  const [thin, middle, long] = [max.x - min.x, max.y - min.y, max.z - min.z].sort((a, b) => a - b) as Vec;
  return max.y > 0.15 && (long > 8 || (long > 2.2 && middle > 0.15) || (middle > 0.45 && thin > 0.2));
}

/** Turns around each axis, in degrees. */
export interface Turn {
  x: number;
  y: number;
  z: number;
}

function turnMatrix({ x = 0, y = 0, z = 0 }: Partial<Turn>): Matrix4 {
  const turn = (degrees: number) => (degrees * Math.PI) / 180;
  return new Matrix4()
    .makeRotationY(turn(y))
    .multiply(new Matrix4().makeRotationZ(turn(z)))
    .multiply(new Matrix4().makeRotationX(turn(x)));
}

const put = (geometry: BufferGeometry, at: Vec, turn: Partial<Turn>) => geometry.applyMatrix4(turnMatrix(turn)).translate(...at);

function extrude(outline: Point[], width: number, cut: number): BufferGeometry {
  const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)));
  const depth = width - 2 * cut;
  return new ExtrudeGeometry(shape, {
    depth, steps: 1, bevelEnabled: cut > 0, bevelSegments: 1, bevelThickness: cut, bevelSize: cut, bevelOffset: -cut,
  }).translate(0, 0, -depth / 2);
}

/** A turned part with flat facets, made of radius and depth pairs, lying along Z. */
export function turned(outline: Point[], sides: number): BufferGeometry {
  const half = Math.PI / sides;
  const geometry = new LatheGeometry(outline.map(([r, z]) => new Vector2(r, z)), sides, half).rotateX(Math.PI / 2).toNonIndexed();
  geometry.computeVertexNormals();
  return geometry;
}

/** Points on part of a circle, from one angle to another in degrees. */
export function arc([x, y]: Point, radius: number, from: number, to: number, steps: number): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [x + Math.cos(a) * radius, y + Math.sin(a) * radius];
  });
}

/** Frees the shapes that a model holds on the graphics card. */
export function freeShapes(model: Object3D): void {
  model.traverse((part) => {
    if (part instanceof Mesh || part instanceof Points || part instanceof LineSegments) part.geometry.dispose();
  });
}
