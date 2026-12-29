import { BoxGeometry, type BufferGeometry, Group, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Object3D, Points } from 'three';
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

  gather(vehicles: readonly Parked[]): void {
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
      const moved = list.map((shape) => shape.geometry.clone().applyMatrix4(shape.matrixWorld));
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
