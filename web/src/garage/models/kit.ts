import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, Matrix4, Shape, SphereGeometry, Uint8BufferAttribute, Vector2, Vector3 } from 'three';
import { careIndex, type CarePart } from '../catalogue/maintenance';
import type { Art } from './art';
import { isSecond, type Scheme } from './schemes';

/** Metres. X points forward, Y up and Z to the right. The origin is on the ground. */
export type Vec = [number, number, number];
export type Point = [number, number];

/** How a surface looks, each value from 0 to 1. */
export interface Look {
  gloss?: number;
  metal?: number;
  /** How easily dirt and rust show on it. */
  dirt?: number;
  rust?: number;
  /** Colour of the light it gives when the lamps are on. */
  glow?: string;
  glowPower?: number;
  /** What the material does with it, see `kinds`. */
  kind?: keyof typeof kinds;
  /** Two more values for the material. For paint, the first one makes it darker. */
  extra?: [number, number];
}

export const kinds = { plain: 0, paint: 1, tread: 2, cloth: 3 } as const;

const linear = new Map<string, Vec>();
/** Colour as the renderer needs it (linear light). */
export function light(css: string): Vec {
  let c = linear.get(css);
  if (!c) linear.set(css, (c = new Color(css).toArray() as Vec));
  return c;
}

/** Mixes two colours. */
export const blend = (a: string, b: string, t: number) => (t === 0 ? a : `#${new Color(a).lerp(new Color(b), t).getHexString()}`);

/** Joined triangles with everything that the material needs to know about them. */
class Buffers {
  position: number[] = [];
  normal: number[] = [];
  color: number[] = [];
  surface: number[] = [];
  glow: number[] = [];
  care: number[] = [];
  uv: number[] = [];
  index: number[] = [];
  /** The first corner of each piece, so that a test can find pieces that touch nothing. */
  pieces: number[] = [];

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('surface', new Uint8BufferAttribute(this.surface, 4, true));
    geometry.setAttribute('glow', new Uint8BufferAttribute(this.glow, 4, true));
    geometry.setAttribute('care', new Uint8BufferAttribute(this.care, 4));
    if (this.uv.length) geometry.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** The colours of a vehicle, and the box over which its paint scheme is spread. */
export interface Coat {
  main: string;
  second: string;
  scheme: Scheme;
  /** From the rear end and the lower edge: x, y, length and height. */
  area: [x: number, y: number, length: number, height: number];
  /** Colour of the wheels. */
  rims: string;
  /** Only the ground is on it, which does not shine. */
  isDull?: boolean;
}

export interface PlacedArt { art: Art; /** Width and height in metres. */ size: Point; /** Where its four corners are in the list of corners. */ start: number }
interface Halo { at: Vec; size: number; colour: string }
interface Pool { corners: Vec[]; colour: Vec }

export interface Turn { x: number; y: number; z: number }

function turnMatrix({ x = 0, y = 0, z = 0 }: Partial<Turn>): Matrix4 {
  const turn = (degrees: number) => (degrees * Math.PI) / 180;
  return new Matrix4().makeRotationY(turn(y)).multiply(new Matrix4().makeRotationZ(turn(z))).multiply(new Matrix4().makeRotationX(turn(x)));
}

/**
 * Collects the shapes of a whole vehicle and joins them into a few meshes: its body, the glass, the pictures on it, and
 * the parts inside, which are only shown when somebody looks at one of them.
 */
export class Kit {
  readonly body = new Buffers();
  readonly glass = new Buffers();
  readonly inner = new Buffers();
  readonly pictures = new Buffers();
  readonly arts: PlacedArt[] = [];
  readonly halos: Halo[] = [];
  readonly pools: Pool[] = [];
  /** The corners of each wheel in the body, and its middle, for a view in which wheels turn. */
  readonly wheels: { from: number; to: number; middle: Vec }[] = [];
  /** The corners of the ears of a dog in the body, and where they grow, for a view with wind. */
  dogEars: { from: number; to: number; middle: Vec } | null = null;
  /** Where the smoke of the engine comes out. */
  readonly outlets: Vec[] = [];
  /** Where a part is, for its mark in the view. */
  readonly anchors = new Map<string, Vec>();
  coats: Coat[] = [];
  /** 0 for the vehicle, 1 for its trailer. */
  unit: 0 | 1 = 0;
  private readonly painted: { corners: [number, number, number]; shade: number; coat: Coat }[] = [];
  private target = this.body;
  private care = 0;
  private matrix = new Matrix4();
  private warp?: (p: Vector3) => void;

  /** `isSmall` leaves out everything that nobody sees from far away. */
  constructor(readonly isSmall = false) {}

  /** Metres by which all tyres are pressed flat. */
  flat = 0;
  /** Without glass, a window is only its frame. */
  hasGlass = true;

  get coat(): Coat {
    return this.coats[this.unit]!;
  }

  /** Everything built inside belongs to this part of the maintenance. */
  part(part: CarePart, build: () => void): this {
    const before = this.care;
    this.care = careIndex(part, this.unit);
    build();
    this.care = before;
    return this;
  }

  /** Where a driver would sit, and the middle of the steering wheel, for a view in which somebody drives. */
  cockpit: { seat: Vec; wheel: Vec } | null = null;

  placeDriver(seat: Vec, wheel: Vec): this {
    const at = (v: Vec) => new Vector3(...v).applyMatrix4(this.matrix).toArray() as Vec;
    this.cockpit = { seat: at(seat), wheel: at(wheel) };
    return this;
  }

  /** Remembers what is built inside as the ears of a dog. */
  ears(root: Vec, build: () => void): this {
    const from = this.body.position.length / 3;
    build();
    this.dogEars = { from, to: this.body.position.length / 3, middle: new Vector3(...root).applyMatrix4(this.matrix).toArray() as Vec };
    return this;
  }

  /** Remembers what is built inside as a wheel around a point. */
  wheel(middle: Vec, build: () => void): this {
    const from = this.body.position.length / 3;
    build();
    this.wheels.push({ from, to: this.body.position.length / 3, middle: new Vector3(...middle).applyMatrix4(this.matrix).toArray() as Vec });
    return this;
  }

  /** Marks where a part is. */
  outlet(at: Vec): this {
    this.outlets.push(new Vector3(...at).applyMatrix4(this.matrix).toArray() as Vec);
    return this;
  }

  anchor(part: CarePart, at: Vec): this {
    this.anchors.set(`${this.unit}:${part}`, new Vector3(...at).applyMatrix4(this.matrix).toArray() as Vec);
    return this;
  }

  /** Shapes under the cab that only show when their part is chosen. */
  hidden(build: () => void): this {
    if (this.isSmall) return this;
    const before = this.target;
    this.target = this.inner;
    build();
    this.target = before;
    return this;
  }

  /** Only for the detailed model. */
  fine(build: () => void): this {
    if (!this.isSmall) build();
    return this;
  }

  /** Moves and turns (in degrees) what is built inside. */
  place(at: Vec, turn: Partial<Turn>, build: () => void): this {
    return this.within(turnMatrix(turn).setPosition(...at), build);
  }

  /** Builds the same on the left side, too. */
  mirrored(build: () => void): this {
    build();
    return this.onLeft(build);
  }

  /** Builds only on the left side what is told for the right one. */
  onLeft(build: () => void): this {
    return this.within(new Matrix4().makeScale(1, 1, -1), build);
  }

  private within(matrix: Matrix4, build: () => void): this {
    const before = this.matrix.clone();
    this.matrix.multiply(matrix);
    build();
    this.matrix.copy(before);
    return this;
  }

  scaled(by: Vec, build: () => void): this {
    return this.within(new Matrix4().makeScale(...by), build);
  }

  /** Moves every corner of the parts built inside, for bent shapes. */
  shaped(warp: (p: Vector3) => void, build: () => void): this {
    const before = this.warp;
    this.warp = warp;
    build();
    this.warp = before;
    return this;
  }

  /** Moves what is built inside back, until all of it is behind a surface. `front` tells the X of that surface for a height and a Z. */
  behind(front: (y: number, z: number) => number, build: () => void): this {
    const { position } = this.target;
    const from = position.length;
    build();
    const toHere = this.matrix.clone().invert();
    const p = new Vector3();
    let out = 0;
    for (let i = from; i < position.length; i += 3) {
      p.fromArray(position, i).applyMatrix4(toHere);
      out = Math.max(out, p.x - front(p.y, p.z));
    }
    const move = new Vector3(-out, 0, 0).applyMatrix4(this.matrix).sub(p.set(0, 0, 0).applyMatrix4(this.matrix));
    for (let i = from; i < position.length; i++) position[i] = position[i]! + move.getComponent((i - from) % 3);
    return this;
  }

  /** The paint of the vehicle, which follows its paint scheme. `shade` makes it darker. */
  paint(shade = 0, look: Look = {}): [string, Look] {
    return [blend(this.coat.main, '#0c1118', shade), { gloss: 0.75, rust: 0.75, kind: 'paint', extra: [shade, 0], ...look }];
  }

  add(geometry: BufferGeometry, colour: string, look: Look = {}, target = this.target): this {
    const position = geometry.getAttribute('position');
    if (this.warp) {
      const p = new Vector3();
      for (let i = 0; i < position.count; i++) {
        this.warp(p.fromBufferAttribute(position, i));
        position.setXYZ(i, p.x, p.y, p.z);
      }
      geometry.computeVertexNormals();
    }
    geometry.applyMatrix4(this.matrix);
    const normal = geometry.getAttribute('normal');
    const given = look.kind === 'tread' ? geometry.getAttribute('care') : undefined; // values that differ from corner to corner
    const { position: positions, normal: normals, color, surface, glow, care, index } = target;
    const start = positions.length / 3;
    target.pieces.push(start);
    const byte = (v: number) => Math.round(v * 255);
    const coat = this.coats[this.unit];
    const isDull = coat?.isDull && (look.kind === 'paint' || colour === coat.second);
    const surfaces = [isDull ? 0.06 : look.gloss ?? 0.15, look.metal ?? 0, look.dirt ?? 1, look.rust ?? 0].map(byte);
    const glows = [...light(look.glow ?? '#000000'), look.glow ? (look.glowPower ?? 1) : 0].map(byte);
    const kind = kinds[look.kind ?? 'plain'];
    const extra = (look.extra ?? [0, 0]).map(byte);
    const isFlipped = this.matrix.determinant() < 0;
    const corners = geometry.getIndex();
    const count = corners?.count ?? position.count;
    const c = light(colour);
    const [places, directions] = [position.array, normal.array];
    for (let i = 0; i < position.count; i++) {
      positions.push(places[i * 3]!, places[i * 3 + 1]!, places[i * 3 + 2]!);
      normals.push(directions[i * 3]!, directions[i * 3 + 1]!, directions[i * 3 + 2]!);
      color.push(c[0], c[1], c[2]);
      surface.push(surfaces[0]!, surfaces[1]!, surfaces[2]!, surfaces[3]!);
      glow.push(glows[0]!, glows[1]!, glows[2]!, glows[3]!);
      care.push(this.care, kind, given ? byte(given.getX(i)) : extra[0]!, given ? byte(given.getY(i)) : extra[1]!);
    }
    for (let i = 0; i < count; i += 3) {
      const triangle: [number, number, number] = corners ? [start + corners.getX(i), start + corners.getX(i + 1), start + corners.getX(i + 2)] : [start + i, start + i + 1, start + i + 2];
      index.push(triangle[0], triangle[isFlipped ? 2 : 1], triangle[isFlipped ? 1 : 2]);
      if (this.isSmall && look.kind === 'paint') this.painted.push({ corners: triangle, shade: extra[0]! / 255, coat: this.coat });
    }
    geometry.dispose();
    return this;
  }

  /**
   * The simple model has no paint scheme in its material, so every face gets one of the two colours. This comes at the
   * end, when the size of the vehicle is known.
   */
  paintFaces(): void {
    const { position, color } = this.body;
    for (const { corners, shade, coat: { area, scheme, second } } of this.painted) {
      const [x, y] = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + position[corner * 3 + axis]!, 0) / 3) as [number, number];
      if (!isSecond(scheme, (x - area[0]) / area[2], (y - area[1]) / area[3])) continue;
      const c = light(blend(second, '#0c1118', shade));
      for (const corner of corners) for (let i = 0; i < 3; i++) color[corner * 3 + i] = c[i]!;
    }
  }

  /** A plain box. `at` is the middle of its bottom, as for all boxes here. */
  box([x, y, z]: Vec, at: Vec, colour: string, look?: Look, turn: Partial<Turn> = {}): this {
    return this.add(put(new BoxGeometry(x, y, z), [at[0], at[1] + y / 2, at[2]], turn), colour, look);
  }

  /** A box with cut edges, which catch the light and look friendlier. */
  block([x, y, z]: Vec, at: Vec, colour: string, look?: Look, cut = 0.06, turn: Partial<Turn> = {}): this {
    if (this.isSmall && cut < 0.08) return this.box([x, y, z], at, colour, look, turn);
    return this.add(put(extrude(cutCorners(x, y, cut), z, cut), [at[0], at[1] + y / 2, at[2]], turn), colour, look);
  }

  /** A side view with straight sides, `width` metres wide and centred on `z`. */
  profile(outline: Point[], width: number, colour: string, look?: Look, cut = 0, z = 0): this {
    return this.add(extrude(outline, width, this.isSmall ? 0 : cut).translate(0, 0, z), colour, look);
  }

  /** A front view of Z and Y, `depth` metres thick. Its front is at `x`, and it can lean back by some degrees around its foot. */
  facing(outline: Point[], depth: number, [x, y, z]: Vec, colour: string, look?: Look, cut = 0, lean = 0): this {
    const geometry = extrude(outline.map(([a, b]) => [-a, b]), depth, this.isSmall ? 0 : cut).translate(0, 0, -depth / 2).rotateY(Math.PI / 2);
    return this.add(put(geometry, [x, y, z], { z: lean }), colour, look);
  }

  /** A round part. Lies along X or Z, or stands along Y. `at` is its middle. */
  rod(radius: number, length: number, at: Vec, axis: 'x' | 'y' | 'z', colour: string, look?: Look, sides = 12, topRadius = radius): this {
    const geometry = new CylinderGeometry(topRadius, radius, length, this.isSmall ? Math.min(sides, 6) : sides);
    if (axis === 'x') geometry.rotateZ(-Math.PI / 2);
    if (axis === 'z') geometry.rotateX(Math.PI / 2);
    return this.add(geometry.translate(...at), colour, look);
  }

  /** A round pipe through some points. */
  pipe(points: Vec[], radius: number, colour: string, look?: Look, sides = 8): this {
    points.slice(1).forEach((to, i) => {
      const [a, b] = [new Vector3(...points[i]!), new Vector3(...to)];
      // A little longer than the way, so that the bends are closed.
      const isLast = i === points.length - 2;
      const length = a.distanceTo(b) + (isLast ? 0 : radius * 0.7);
      const geometry = new CylinderGeometry(radius, radius, length, this.isSmall ? 4 : sides, 1, points.length > 2 && i > 0 && !isLast).translate(0, length / 2, 0);
      const way = b.clone().sub(a).normalize();
      this.add(geometry.applyMatrix4(alongY(way)).translate(...points[i]!), colour, look);
    });
    return this;
  }

  /** A straight square bar between two points. */
  bar(from: Vec, to: Vec, thickness: number, colour: string, look?: Look, height = thickness): this {
    const [a, b] = [new Vector3(...from), new Vector3(...to)];
    const geometry = new BoxGeometry(thickness, height, a.distanceTo(b));
    const middle = a.clone().add(b).multiplyScalar(0.5);
    const up = Math.abs(b.y - a.y) > 0.99 * a.distanceTo(b) ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    return this.add(geometry.applyMatrix4(new Matrix4().lookAt(a, b, up)).translate(...middle.toArray()), colour, look);
  }

  /** A soft round shape. `at` is its middle. */
  ball([x, y, z]: Vec, at: Vec, colour: string, look?: Look, turn: Partial<Turn> = {}, sides = 8): this {
    return this.add(put(new SphereGeometry(0.5, sides, Math.ceil(sides * 0.7)).scale(x, y, z), at, turn), colour, look);
  }

  /** Radius and Z pairs turned around the Z axis at `at`. Round along the turn, with clear edges across. */
  turned(outline: Point[], at: Vec, colour: string, look?: Look, sides = 20): this {
    return this.add(lathe(outline, this.isSmall ? 10 : sides).translate(...at), colour, look);
  }

  /** Flat faces with four corners each, seen from outside against the clock. */
  faces(all: [Vec, Vec, Vec, Vec][], colour: string, look?: Look, target?: Buffers): this {
    const quads = all.filter(([a, b, c, d]) => Math.hypot(...cross(sub(c, a), sub(d, b))) > 1e-7); // some are only a line
    if (!quads.length) return this;
    const geometry = new BufferGeometry();
    const normals = quads.flatMap((quad) => {
      const n = normalOf(quad).toArray();
      return [...n, ...n, ...n, ...n];
    });
    geometry.setAttribute('position', new Float32BufferAttribute(quads.flat(2), 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setIndex(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)));
    return this.add(geometry, colour, look, target);
  }

  /** A window. One can look through it, and it has a dark frame: below, in front, above and behind. */
  window(corners: [Vec, Vec, Vec, Vec], frame: [number, number, number, number] = [0.045, 0.045, 0.045, 0.045]): this {
    const inside = inset(corners, frame);
    const rim = corners.map((_, i) => [corners[i]!, corners[(i + 1) % 4]!, inside[(i + 1) % 4]!, inside[i]!] as [Vec, Vec, Vec, Vec]).filter((_, i) => frame[i]! > 0);
    this.faces(rim, '#1c2127', { gloss: 0.4 });
    if (!this.hasGlass) return this.isSmall ? this.faces([inside], '#0b0e11', { gloss: 0.05 }) : this.faces(rim.map(turnOver), '#1c2127');
    if (this.isSmall) return this.faces([inside], '#1b2a39', { gloss: 1, metal: 0.1 });
    this.faces(rim.map(turnOver), '#1c2127');
    return this.faces([inside], '#223445', { gloss: 1, metal: 0.1, dirt: 0.6 }, this.glass);
  }

  /** A picture or text that lies on a surface. `at` is its middle, and `right` and `up` say how it lies. */
  picture(art: Art, [width, height]: Point, at: Vec, right: Vec, up: Vec): this {
    if (this.isSmall) return this;
    const isFlipped = this.matrix.determinant() < 0;
    const [middle, r, u] = [new Vector3(...at), new Vector3(...right).normalize(), new Vector3(...up).normalize()];
    const corner = (x: number, y: number) => middle.clone().addScaledVector(r, x * width).addScaledVector(u, y * height).toArray() as Vec;
    this.arts.push({ art, size: [width, height], start: this.pictures.position.length / 3 });
    this.faces([[corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)]], '#ffffff', { gloss: 0.5 }, this.pictures);
    // On the left side the picture must not be the wrong way round.
    this.pictures.uv.push(...(isFlipped ? [1, 0, 0, 0, 0, 1, 1, 1] : [0, 0, 1, 0, 1, 1, 0, 1]));
    return this;
  }

  /** The glow around a lamp. */
  lamp(at: Vec, size: number, colour: string): this {
    this.halos.push({ at: new Vector3(...at).applyMatrix4(this.matrix).toArray() as Vec, size, colour });
    return this;
  }

  /** The light of a lamp on the floor. */
  shine([x, z]: Point, [w, d]: Point, colour: string, power = 1, y = 0.02): this {
    const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([sx, sz]) => new Vector3(x + (sx! * w) / 2, y, z + (sz! * d) / 2).applyMatrix4(this.matrix).toArray() as Vec);
    this.pools.push({ corners, colour: light(colour).map((v) => v * power) as Vec });
    return this;
  }
}

const put = (geometry: BufferGeometry, at: Vec, turn: Partial<Turn>) => geometry.applyMatrix4(turnMatrix(turn)).translate(...at);

/** A turn that brings the Y axis into a direction. */
function alongY(way: Vector3): Matrix4 {
  const side = Math.abs(way.y) > 0.99 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const x = side.cross(way).normalize();
  return new Matrix4().makeBasis(x, way, x.clone().cross(way));
}

/** The outline of a box of this size with cut corners, around its middle. */
export function cutCorners(width: number, height: number, cut: number): Point[] {
  const [w, h] = [width / 2, height / 2];
  return [[-w + cut, -h], [w - cut, -h], [w, -h + cut], [w, h - cut], [w - cut, h], [-w + cut, h], [-w, h - cut], [-w, -h + cut]];
}

function extrude(outline: Point[], width: number, cut: number): BufferGeometry {
  const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)));
  const depth = width - 2 * cut;
  return new ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: cut > 0, bevelSegments: 1, bevelThickness: cut, bevelSize: cut, bevelOffset: -cut }).translate(0, 0, -depth / 2);
}

function lathe(outline: Point[], sides: number): BufferGeometry {
  const geometry = new BufferGeometry();
  const [position, normal, care, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  outline.slice(1).forEach(([r1, z1], i) => {
    const [r0, z0] = outline[i]!;
    const length = Math.hypot(r1 - r0, z1 - z0) || 1;
    const [out, along] = [(z1 - z0) / length, -(r1 - r0) / length];
    for (let s = 0; s < sides; s++) {
      const start = position.length / 3;
      for (const [step, r, z, v] of [[0, r0, z0, 0], [1, r0, z0, 0], [1, r1, z1, 1], [0, r1, z1, 1]] as const) {
        // Half a side further, so that a flat one stands on the ground.
        const a = ((s + step + 0.5) / sides) * Math.PI * 2 - Math.PI / 2;
        position.push(Math.cos(a) * r, Math.sin(a) * r, z);
        normal.push(Math.cos(a) * out, Math.sin(a) * out, along);
        care.push(step, v);
      }
      if (r0 > 0) index.push(start, start + 1, start + 2);
      if (r1 > 0) index.push(start, start + 2, start + 3);
    }
  });
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('care', new Float32BufferAttribute(care, 2));
  geometry.setIndex(index);
  return geometry;
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mix = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export { mix as between };

const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function normalOf([a, b, c, d]: [Vec, Vec, Vec, Vec]): Vector3 {
  return new Vector3(...cross(sub(c, a), sub(d, b))).normalize();
}

/** The same face seen from behind. */
export const turnOver = ([a, b, c, d]: [Vec, Vec, Vec, Vec]): [Vec, Vec, Vec, Vec] => [d, c, b, a];

/** The face within a frame, whose sides are as wide as told, in metres. */
export function inset(corners: [Vec, Vec, Vec, Vec], frame: [number, number, number, number]): [Vec, Vec, Vec, Vec] {
  const [a, b, c, d] = corners;
  const long = (p: Vec, q: Vec) => Math.max(0.001, Math.hypot(...sub(p, q)));
  const [across, up] = [(long(a, b) + long(d, c)) / 2, (long(a, d) + long(b, c)) / 2];
  const at = (u: number, v: number) => mix(mix(a, b, u), mix(d, c, u), v);
  const [low, front, top, back] = [frame[0] / up, frame[1] / across, frame[2] / up, frame[3] / across];
  return [at(back, low), at(1 - front, low), at(1 - front, 1 - top), at(back, 1 - top)];
}

/** Points on part of a circle, from one angle to another in degrees. */
export function arc([x, y]: Point, radius: number, from: number, to: number, steps: number): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [x + Math.cos(a) * radius, y + Math.sin(a) * radius];
  });
}
