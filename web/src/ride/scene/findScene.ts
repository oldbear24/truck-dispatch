import { BackSide, type BufferGeometry, Color, Group, Mesh, MeshBasicMaterial, type PerspectiveCamera, Vector3 } from 'three';
import type { Season } from '../../yard/outside';
import { balloonAt, type Driving, drivingAs, grounds, hasTrain, type Standing, standingAt, type Sticker } from '../finds';
import { type Path, spotAt, step } from '../path';
import type { Air } from '../weather';
import type { Origin } from './batches';
import { createFind, sizeOf } from './findShapes';
import type { Materials } from './materials';
import type { Scenery } from './scenery';
import { createShape } from './shapes';

/** Metres from the truck in which things for the album are there, and how many of them at the same time. */
const [reach, most] = [250, 7];
/** Samples of the way that share one balloon. */
const balloonCell = 210;
/** How long the edge around a found thing shines, in milliseconds. */
export const shines = 1500;

export interface Now { day: number; season: Season; hour: number; air: Air }
type Kind = Standing | Driving | 'balloon';
/** Something that one can tap now. X, y and z are counted from the truck. */
interface Target { sticker: Sticker; x: number; y: number; z: number; wide: number; shape: () => BufferGeometry; turn: number; size: number; isShared: boolean }

export interface Found { sticker: Sticker; /** Where it is in the picture, in points of the page. */ x: number; y: number }

/** Everything in the land that belongs into the album. */
export class FindScene {
  readonly group = new Group();
  private shapes = new Map<Kind, BufferGeometry>();
  private standing = new Map<string, { mesh: Mesh; kind: Standing; x: number; y: number; z: number; turn: number }>();
  private drivers = new Map<Driving, Mesh>();
  /** Who drives past now. */
  private cars: { id: number; as: Driving | null; x: number; y: number; z: number; turn: number; nation: () => string }[] = [];
  /** What each car is on this day. It stays that while one sees it, also when it comes to another road. */
  private known = new Map<number, Driving | null>();
  private knownFor = -1;
  private balloon: Mesh | null = null;
  private balloonCell = -1;
  private high = 0;
  private edge = new Mesh<BufferGeometry, MeshBasicMaterial>(undefined, new MeshBasicMaterial({ color: new Color('#fff6dc'), side: BackSide, fog: false, transparent: true }));
  private edgeSince = -Infinity;
  private edgeAt: Target | null = null;
  private last = 0;

  constructor(private path: Path, private scenery: Scenery, private materials: Materials) {
    this.edge.visible = false;
    this.edge.renderOrder = 7;
    this.group.add(this.edge);
  }

  private shapeOf(kind: Kind): BufferGeometry {
    let shape = this.shapes.get(kind);
    if (!shape) this.shapes.set(kind, (shape = createFind(kind)));
    return shape;
  }

  private meshOf(kind: Kind): Mesh {
    const mesh = new Mesh(this.shapeOf(kind), this.materials.finds);
    this.group.add(mesh);
    return mesh;
  }

  /** Puts everything where it is now. For a calm picture, the balloon does not sway. */
  update(origin: Origin, at: number, now: Now, clock: number, isCalm = false): void {
    // Which spots are close changes slowly.
    if (clock - this.last > 700 || !this.last) {
      this.last = clock;
      this.settle(origin, now);
    }
    for (const { mesh, x, y, z } of this.standing.values()) mesh.position.set(x - origin.x, y - origin.y, z - origin.z);
    this.fly(origin, at, now, isCalm ? 0 : clock / 1000);
    const { edge, edgeAt } = this;
    const since = clock - this.edgeSince;
    edge.visible = edgeAt !== null && since < shines;
    if (edge.visible && edgeAt) edge.material.opacity = Math.min(1, (shines - since) / 500);
  }

  private settle(origin: Origin, now: Now): void {
    const wanted = this.scenery.spots(origin, reach)
      .map((spot) => ({ ...spot, kind: standingAt({ ...spot, ground: grounds[Math.floor(spot.ground)] ?? 'other', isHigh: spot.ground % 1 > 0.2 }, now), key: spot.luck.toFixed(6) }))
      .filter((spot): spot is typeof spot & { kind: Standing } => spot.kind !== null).sort((a, b) => a.far - b.far).slice(0, most);
    for (const [key, { mesh, kind }] of this.standing) {
      if (wanted.some((spot) => spot.key === key && spot.kind === kind)) continue;
      mesh.removeFromParent();
      this.standing.delete(key);
    }
    for (const { key, kind, x, y, z, turn } of wanted) {
      if (this.standing.has(key)) continue;
      const mesh = this.meshOf(kind);
      // Buildings look at those who come, everything else as it likes.
      const facing = kind === 'windmill' || kind === 'castle' ? Math.atan2(origin.x - x, origin.z - z) : turn;
      mesh.rotation.y = facing;
      this.standing.set(key, { mesh, kind, x, y, z, turn: facing });
    }
  }

  private fly(origin: Origin, at: number, now: Now, seconds: number): void {
    // The one that comes next, or the one that one is just passing
    const cell = Math.floor((at + 20) / balloonCell);
    const place = balloonAt(Math.round(this.path.real[Math.min(this.path.count - 1, cell * balloonCell)]! / 7) + cell, now);
    if (!place) {
      if (this.balloon) this.balloon.visible = false;
      return;
    }
    this.balloon ??= this.meshOf('balloon');
    this.balloon.visible = true;
    const { x, z, dx, dz } = spotAt(this.path, Math.min(this.path.count - 1, (cell + 0.5) * balloonCell) + place.ahead / step);
    const drift = 14 * Math.sin(seconds / 47 + place.shade * 6);
    const [bx, bz] = [x - dz * place.side + drift, z + dx * place.side];
    const land = Math.max(this.scenery.heightAt(at), this.scenery.landAt(bx, bz) ?? -Infinity);
    // It goes slowly over a hill, and does not jump when the land comes.
    this.high = this.balloonCell === cell ? this.high + (land - this.high) * 0.02 : land;
    this.balloonCell = cell;
    this.balloon.position.set(bx - origin.x, this.high + place.up + 1.5 * Math.sin(seconds / 5) - origin.y, bz - origin.z);
    this.balloon.rotation.y = seconds / 40 + place.shade * 6;
  }

  /** What drives there instead of a car, if anything does. */
  begin(): void {
    this.cars = [];
    for (const mesh of this.drivers.values()) mesh.visible = false;
  }

  /** A car at its place, as something special or as it is. Tells whether the usual car is not needed. */
  drive(id: number, kind: string | undefined, now: Now, x: number, y: number, z: number, turn: number, size: number, nation: () => string): boolean {
    if (now.day !== this.knownFor || this.known.size > 400) this.known.clear();
    this.knownFor = now.day;
    let as = this.known.get(id);
    if (as === undefined) this.known.set(id, (as = drivingAs(id, kind, now)));
    this.cars.push({ id, as, x, y, z, turn, nation });
    if (!as) return false;
    let mesh = this.drivers.get(as);
    if (!mesh) {
      this.drivers.set(as, (mesh = this.meshOf(as)));
      mesh.visible = false;
    }
    // There is only one of each kind at a time.
    if (mesh.visible) return false;
    mesh.visible = true;
    mesh.position.set(x, y, z);
    mesh.rotation.y = turn;
    mesh.scale.setScalar(size);
    return true;
  }

  private *targets(origin: Origin, now: Now, other: boolean): Generator<Target> {
    const own = (sticker: Kind, x: number, y: number, z: number, turn: number, size = 1): Target => ({ sticker, x, y: y + sizeOf[sticker][1], z, wide: sizeOf[sticker][0], shape: () => this.shapeOf(sticker), turn, size, isShared: true });
    for (const { kind, x, y, z, turn } of this.standing.values()) yield own(kind, x - origin.x, y - origin.y, z - origin.z, turn);
    if (this.balloon?.visible) { const { position: p, rotation } = this.balloon; yield own('balloon', p.x, p.y, p.z, rotation.y); }
    for (const { as, x, y, z, turn, nation } of this.cars) {
      if (as) yield own(as, x, y, z, turn);
      // The plate of a usual car can only be read from close by.
      else if (Math.hypot(x, z) < 75) yield { sticker: `plate-${nation().toLowerCase()}` as Sticker, x, y: y + 0.7, z, wide: 2.2, shape: () => createShape('car', true, false), turn, size: 1, isShared: false };
    }
    if (other) yield { sticker: 'other-truck', x: 0, y: 1.4, z: 0, wide: 4, shape: () => createShape('car', true, false), turn: 0, size: 0, isShared: false };
    // What stands in the land anyway
    for (const { thing, x, y, z, turn, width, height, depth, shade } of this.scenery.thingsNear(origin, 160, ['cow', 'haystack', 'church', 'wagon'])) {
      if (thing === 'wagon' && !hasTrain(shade, now.day)) continue;
      const [sticker, wide, up] = thing === 'cow' ? ['cow', 1.4, 1] as const : thing === 'haystack' ? ['hay', 1.2, 1] as const : thing === 'church' ? ['church', Math.max(width, depth) / 2, height / 2] as const : ['train', 6.5, 2] as const;
      yield { sticker, x: x - origin.x, y: y - origin.y + up, z: z - origin.z, wide, shape: () => (thing === 'wagon' ? createFind('wagon') : createShape(thing as 'cow', true, false).scale(width, height, depth)), turn, size: 1, isShared: false };
    }
  }

  /** What lies under a finger, `px` and `py` in points of a page of `width` and `height`. The nearest thing counts, and nothing behind a hill. */
  tap(px: number, py: number, width: number, height: number, camera: PerspectiveCamera, origin: Origin, now: Now, isOther: boolean, clock: number): Found | null {
    let best: { far: number; target: Target; x: number; y: number } | null = null;
    const [at, edge] = [new Vector3(), new Vector3()];
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    for (const target of this.targets(origin, now, isOther)) {
      at.set(target.x, target.y, target.z);
      const far = at.distanceTo(camera.position);
      if (far > 420) continue;
      edge.copy(at).addScaledVector(right, target.wide).project(camera);
      at.project(camera);
      if (at.z > 1) continue;
      const [x, y] = [((at.x + 1) / 2) * width, ((1 - at.y) / 2) * height];
      const radius = Math.max(16, (Math.abs(edge.x - at.x) / 2) * width + 10);
      if (Math.hypot(px - x, py - y) > radius || (best && best.far < far) || this.isHidden(camera, target, origin)) continue;
      best = { far, target, x, y };
    }
    if (!best) return null;
    this.shine(best.target, clock);
    return { sticker: best.target.sticker, x: best.x, y: best.y };
  }

  private isHidden({ position: p }: PerspectiveCamera, { x, y, z }: Target, origin: Origin): boolean {
    for (let t = 0.2; t < 0.93; t += 0.08) {
      const land = this.scenery.landAt(p.x + (x - p.x) * t + origin.x, p.z + (z - p.z) * t + origin.z);
      if (land !== null && land - origin.y > p.y + (y + 1 - p.y) * t + 0.5) return true;
    }
    return false;
  }

  /** A thin light edge around it, for a moment. */
  private shine(target: Target, clock: number): void {
    if (this.edgeAt && !this.edgeAt.isShared) this.edge.geometry.dispose();
    this.edgeAt = target.size ? target : null;
    this.edgeSince = clock;
    if (!target.size) return;
    this.edge.geometry = target.shape();
    const grow = 1 + Math.max(0.05, 0.09 / Math.max(1, target.wide / 2.5));
    this.edge.scale.setScalar(target.size * grow);
    const up = target.isShared ? sizeOf[target.sticker as Kind][1] : target.sticker.startsWith('plate') ? 0.7 : target.sticker === 'train' ? 2 : target.sticker === 'church' ? 0 : 1;
    this.edge.position.set(target.x, target.y - up - 0.04, target.z);
    this.edge.rotation.y = target.turn;
  }

  /** The edge stays with what it belongs to while the truck drives on. */
  shift(dx: number, dy: number, dz: number): void {
    if (this.edge.visible) this.edge.position.set(this.edge.position.x - dx, this.edge.position.y - dy, this.edge.position.z - dz);
  }

  dispose(): void {
    for (const shape of this.shapes.values()) shape.dispose();
    if (this.edgeAt && !this.edgeAt.isShared) this.edge.geometry.dispose();
    this.edge.material.dispose();
  }
}
