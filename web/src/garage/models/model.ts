import { Box3, BufferGeometry, CanvasTexture, Float32BufferAttribute, Group, Mesh, Points, SRGBColorSpace, type Texture } from 'three';
import { careAt, careIndex, type CarePart, careParts, conditionOf, insideParts } from '../catalogue/maintenance';
import { asFound } from '../catalogue/barn';
import type { Vehicle } from '../catalogue/vehicles';
import { arrange, drawArt } from './art';
import { buildVehicle } from './build';
import { type Kit, light } from './kit';
import { createValues, Materials, type Values } from './material';

/** The glow around the lamps. */
export function haloShape({ halos }: Kit): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(halos.flatMap((h) => h.at), 3));
  geometry.setAttribute('color', new Float32BufferAttribute(halos.flatMap((h) => light(h.colour)), 3));
  geometry.setAttribute('width', new Float32BufferAttribute(halos.map((h) => h.size), 1));
  return geometry;
}

/** The light of the lamps on the floor. */
export function poolShape({ pools }: Kit): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(pools.flatMap((p) => p.corners.flat()), 3));
  geometry.setAttribute('color', new Float32BufferAttribute(pools.flatMap((p) => [p.colour, p.colour, p.colour, p.colour].flat()), 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(pools.flatMap(() => [0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex(pools.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner)));
  return geometry;
}

/** Paints all stickers and texts of a vehicle on one canvas and tells the shapes where theirs is. The canvas has this many points along each side. */
export function paintPictures(kit: Kit, side = 1024): Texture | null {
  if (!kit.arts.length || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const pen = canvas.getContext('2d')!;
  // The same picture on both sides, or in front and behind, is painted only once.
  const keys = kit.arts.map(({ art, size }) => JSON.stringify([art, size]));
  const each = [...new Set(keys)];
  // Large letters need fewer points, and the small ones on a number plate more, if somebody can come close to them.
  const spots = arrange(each.map((key): [number, number] => { const { art, size: [w, h] } = kit.arts[keys.indexOf(key)]!; const fine = art.kind === 'number' && side >= 1024 ? 1.9 : w > 1.5 ? 0.5 : 1; return [w * fine, h * fine]; }), side);
  each.forEach((key, i) => { const { x, y, w, h } = spots[i]!; drawArt(pen, x, y, w, h, kit.arts[keys.indexOf(key)]!.art); });
  kit.arts.forEach(({ start }, i) => {
    const { x, y, w, h } = spots[each.indexOf(keys[i]!)]!;
    for (let corner = start; corner < start + 4; corner++) {
      const { uv } = kit.pictures;
      uv[corner * 2] = (x + uv[corner * 2]! * w) / side;
      uv[corner * 2 + 1] = 1 - (y + (1 - uv[corner * 2 + 1]!) * h) / side;
    }
  });
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A vehicle in 3D with all details, and the values that change its look without a new model. */
export class Model {
  readonly group = new Group();
  readonly box: Box3;
  readonly anchors: Kit['anchors'];
  readonly body: Mesh;
  readonly wheels: Kit['wheels'];
  readonly outlets: Kit['outlets'];
  readonly cockpit: Kit['cockpit'];
  readonly dogEars: Kit['dogEars'];
  private readonly inner: Mesh;
  private lamps = 1;
  private readonly values: Values;
  private readonly materials: Materials;
  private readonly texture: Texture | null;

  /** A vehicle with its trailer, or alone. */
  static of(vehicle: Vehicle, trailer?: Vehicle | null, isPulled = false): Model {
    return new Model(buildVehicle(vehicle, trailer, false, isPulled), [asFound(vehicle), ...(trailer ? [trailer] : [])]);
  }

  /** `worn` tells how dirty and how old each of the two is. */
  constructor(kit: Kit, worn: readonly Vehicle[]) {
    this.anchors = kit.anchors;
    this.wheels = kit.wheels;
    this.outlets = kit.outlets;
    this.cockpit = kit.cockpit;
    this.dogEars = kit.dogEars;
    this.values = createValues(kit.coats);
    this.texture = paintPictures(kit);
    this.materials = new Materials(this.values, this.texture);
    const { body, inner, glass, pictures, halo, pool } = this.materials;
    this.body = new Mesh(kit.body.build(), body);
    this.body.castShadow = this.body.receiveShadow = true;
    this.inner = new Mesh(kit.inner.build(), inner);
    this.inner.renderOrder = 5;
    // Drawn last and over everything, as if one could look through the paint.
    this.inner.onBeforeRender = (renderer) => renderer.clearDepth();
    this.inner.visible = false;
    this.group.add(this.body, this.inner);
    if (kit.pictures.index.length && this.texture) this.group.add(ordered(new Mesh(kit.pictures.build(), pictures), 1));
    if (kit.glass.index.length) this.group.add(ordered(new Mesh(kit.glass.build(), glass), 2));
    if (kit.pools.length) this.group.add(ordered(new Mesh(poolShape(kit), pool), 0));
    if (kit.halos.length) this.group.add(ordered(new Points(haloShape(kit), halo), 3));
    this.body.geometry.computeBoundingBox();
    this.box = this.body.geometry.boundingBox!.clone();
    worn.forEach((vehicle, unit) => this.wear(vehicle, unit as 0 | 1));
  }

  private wear({ condition, dirt = 0 }: Vehicle, unit: 0 | 1): void {
    for (const part of Object.keys(careParts) as CarePart[]) this.values.uCare.value[careIndex(part, unit)] = conditionOf(condition, part) / 100;
    this.values.uDirt.value[unit] = dirt;
  }

  /** Lights a part up, and looks through the body when it is inside. */
  highlight(hot: number | null, picked: number | null, isInside: boolean): void {
    const found = hot === null ? undefined : careAt(hot);
    // The body stays dark while one looks through it.
    this.values.uHot.value = isInside && !(found && insideParts.has(found.part)) ? -1 : (hot ?? -1);
    this.values.uPicked.value = picked ?? -1;
    this.values.uDim.value = isInside ? 0.82 : 0;
    this.inner.visible = isInside;
    this.setLamps(this.lamps);
  }

  /** Switches the lamps, from 0 for off to 1 for on. */
  setLamps(amount: number): void {
    this.lamps = amount;
    this.values.uLamps.value = amount;
    // The glow would hide what is inside.
    const isInside = this.values.uDim.value > 0;
    for (const material of [this.materials.halo, this.materials.pool]) {
      material.opacity = amount * 0.45;
      material.visible = amount > 0.01 && !isInside;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((part) => { if (part instanceof Mesh || part instanceof Points) part.geometry.dispose(); });
    this.materials.dispose();
    this.texture?.dispose();
  }
}

function ordered<T extends Mesh | Points>(part: T, order: number): T {
  part.renderOrder = order;
  return part;
}

