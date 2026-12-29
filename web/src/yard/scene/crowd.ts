import { Box3, BoxGeometry, BufferAttribute, BufferGeometry, Group, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Object3D, Points, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { freeShapes } from '../models/kit';
import { type Model, sizeOf } from '../vehicle';

// Many vehicles that stand still, drawn as if they were one. Each of them alone needs up to four draw calls, and the same again for its shadow.

/** From so many on, it is worth it. */
export const crowded = 9;

interface Parked { model: Model; parts: readonly Group[] }

/** Is in the picture only for the shadow that it throws. */
const unseen = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });

export class Crowd {
  readonly group = new Group();
  /** What the vehicles would draw themselves. */
  private hidden: Object3D[] = [];

  /** @param least Parts that are smaller than this, in metres, are left out. From far away, nobody misses them. */
  gather(vehicles: readonly Parked[], least: number): void {
    this.scatter();
    if (vehicles.length < crowded) return;
    const shapes = new Map<Material, (Mesh | Points)[]>();
    for (const { parts } of vehicles) {
      for (const part of parts) {
        part.updateMatrixWorld(true);
        for (const shape of shapesOf(part)) shapes.set(shape.material as Material, [...shapes.get(shape.material as Material) ?? [], shape]);
      }
    }
    for (const [material, list] of shapes) {
      if (list.length < 2) continue;
      const moved = list.map((shape) => (shape instanceof Mesh && least && shape.geometry.hasAttribute('normal') ? simpler(shape.geometry, least) : shape.geometry).clone().applyMatrix4(shape.matrixWorld));
      const all = mergeGeometries(moved);
      for (const one of moved) one.dispose();
      const [first] = list;
      const merged = first instanceof Points ? new Points(all, material) : new Mesh(all, material);
      merged.renderOrder = first!.renderOrder;
      merged.receiveShadow = first!.receiveShadow;
      this.group.add(merged);
      for (const shape of list) shape.visible = false;
      this.hidden.push(...list);
    }
    const shadow = new Mesh(mergeGeometries(vehicles.flatMap(boxesOf)), unseen);
    shadow.castShadow = true;
    this.group.add(shadow);
  }

  /** Lets every vehicle draw itself again. */
  scatter(): void {
    for (const shape of this.hidden) shape.visible = true;
    this.hidden = [];
    freeShapes(this.group);
    this.group.clear();
  }
}

const simple = new WeakMap<BufferGeometry, { least: number; shape: BufferGeometry }>();

/** The same shape without its small parts and without its underside. It keeps every colour, so each vehicle still looks like itself. */
export function simpler(geometry: BufferGeometry, least: number): BufferGeometry {
  const known = simple.get(geometry);
  if (known?.least === least) return known.shape;
  const [position, normal, index] = [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getIndex()!];
  // Corners belong to the same part if a triangle joins them, or if they are at the same point.
  const root = Array.from({ length: position.count }, (_, i) => i);
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]!]!;
    return i;
  };
  const points = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    const key = `${Math.round(position.getX(i) * 1e3)} ${Math.round(position.getY(i) * 1e3)} ${Math.round(position.getZ(i) * 1e3)}`;
    if (points.has(key)) root[find(i)] = find(points.get(key)!);
    else points.set(key, i);
  }
  for (let i = 0; i < index.count; i += 3) for (const k of [1, 2]) root[find(index.getX(i + k))] = find(index.getX(i));
  const boxes = new Map<number, Box3>();
  const spot = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const part = find(i);
    if (!boxes.has(part)) boxes.set(part, new Box3());
    boxes.get(part)!.expandByPoint(spot.fromBufferAttribute(position, i));
  }
  const isLarge = new Map([...boxes].map(([part, box]) => [part, box.getSize(spot).toArray().sort((a, b) => a - b)[1]! >= least]));
  const kept = Array.from({ length: index.count / 3 }, (_, i) => [0, 1, 2].map((k) => index.getX(i * 3 + k)))
    .filter((corners) => isLarge.get(find(corners[0]!)) && !corners.every((c) => normal.getY(c) < -0.95));
  // Only the corners that are still needed
  const shape = new BufferGeometry();
  const used = [...new Set(kept.flat())];
  const place = new Map(used.map((from, to) => [from, to]));
  for (const [name, all] of Object.entries(geometry.attributes)) {
    const { itemSize, normalized } = all;
    const array = new (all.array.constructor as Float32ArrayConstructor)(used.length * itemSize);
    used.forEach((from, to) => { for (let k = 0; k < itemSize; k++) array[to * itemSize + k] = all.array[from * itemSize + k]!; });
    shape.setAttribute(name, new BufferAttribute(array, itemSize, normalized));
  }
  shape.setIndex(kept.flatMap((corners) => corners.map((c) => place.get(c)!)));
  simple.set(geometry, { least, shape });
  return shape;
}

/** Everything visible in a part, without its pictures, which have a texture of their own. */
function shapesOf(part: Object3D): (Mesh | Points)[] {
  if (!part.visible) return [];
  const isShape = (part instanceof Mesh || part instanceof Points) && !(part.material instanceof MeshStandardMaterial && part.material.map);
  return [...(isShape ? [part as Mesh | Points] : []), ...part.children.flatMap(shapesOf)];
}

/** Boxes a little smaller than a vehicle, so that they throw its shadow but none on itself. */
function boxesOf({ model, parts }: Parked): BufferGeometry[] {
  const { x, y, z, ahead = 0 } = sizeOf(model);
  const box = (from: number, to: number, top: number) => new BoxGeometry(to - from, top - 0.4, 2 * z - 0.3).translate((from + to) / 2, (top + 0.4) / 2, 0).applyMatrix4(parts[0]!.matrixWorld);
  const [back, front] = [ahead - x + 0.15, ahead + x - 0.6];
  if (model.kind !== 'truck') return [box(back, front, y * (model.kind === 'van' ? 0.7 : 0.94))];
  const trailer = model.trailer && sizeOf({ vehicle: model.trailer, trailer: null }).y;
  return [box(3.1, front, 2.3), ...(trailer ? [box(back, 1.9, trailer * 0.94)] : [])];
}
