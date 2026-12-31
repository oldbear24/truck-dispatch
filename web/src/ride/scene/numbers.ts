import { BufferAttribute, BufferGeometry, CanvasTexture, DynamicDrawUsage, Mesh, type MeshLambertMaterial, SRGBColorSpace } from 'three';
import { drawPlate, inventedPlate } from '../../plates/plate';
import type { PropName } from '../stand';
import { nationOf, nations, numbersPerNation as perNation } from '../traffic';
import type { Origin } from './batches';
import type { Materials } from './materials';

/** Where the plates are on the cars and trucks of others: metres ahead of the middle, and above the road. */
const places: Partial<Record<PropName, readonly (readonly [ahead: number, up: number])[]>> = {
  car: [[2.112, 0.5], [-2.112, 0.5]], lorry: [[4.812, 0.76], [-7.362, 1.42]],
};
places.lorryBlue = places.lorryGreen = places.lorry!;
export const hasNumber = (prop: PropName): boolean => prop in places;

/** Nobody could read them from further away, in metres. */
const reach = 75;
const [wide, high] = [0.52, 0.11];
/** Points of one plate in the picture, which has a column for each country. */
const [cellWide, cellHigh] = [204, 46];
const [sheetWide, sheetHigh] = [1024, 512];

/** The number plates of all strangers around the truck, as one mesh. Few different ones are enough, because one never sees many. */
export class Numbers {
  readonly mesh: Mesh<BufferGeometry, MeshLambertMaterial>;
  private readonly canvas = Object.assign(document.createElement('canvas'), { width: sheetWide, height: sheetHigh });
  private readonly texture = new CanvasTexture(this.canvas);
  private readonly painted = new Set<string>();
  /** Whoever crosses a border keeps the plate. */
  private readonly known = new Map<number, string>();
  private count = 0;

  /** The country on the plate of a stranger, if one can see it now. */
  nationOf(id: number): string | undefined {
    return this.known.get(id);
  }

  constructor(materials: Materials, private room = 60) {
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 4;
    const geometry = new BufferGeometry();
    for (const [name, size] of [['position', 3], ['uv', 2]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(room * 4 * size), size).setUsage(DynamicDrawUsage));
    geometry.setAttribute('color', new BufferAttribute(new Uint8Array(room * 12).fill(255), 3, true));
    geometry.setIndex(Array.from({ length: room }, (_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)).flat());
    this.mesh = new Mesh(geometry, materials.picture(this.texture));
    this.mesh.frustumCulled = false;
  }

  /** Paints the plates of a country when the first car from there comes. */
  private paint(country: string): void {
    if (this.painted.has(country)) return;
    this.painted.add(country);
    const pen = this.canvas.getContext('2d')!;
    const column = nations.indexOf(country);
    for (let i = 0; i < perNation; i++) drawPlate(pen, column * cellWide + 2, i * cellHigh + 2, cellWide - 4, cellHigh - 4, inventedPlate(country, column * 100 + i));
    this.texture.needsUpdate = true;
  }

  clear(): void {
    this.count = 0;
  }

  /** `id` tells who it is, and `here` tells the country of the road. The place is counted from the truck. */
  add(prop: PropName, id: number, here: () => string | undefined, { x, y, z }: Origin, turn: number, size: number): void {
    if (Math.hypot(x, z) > reach || size < 0.9) return;
    let country = this.known.get(id);
    if (!country) {
      const road = here();
      if (!road) return;
      if (this.known.size > 300) this.known.clear();
      this.known.set(id, (country = nationOf(id, road)));
    }
    this.paint(country);
    const { position, uv } = this.mesh.geometry.attributes as { position: BufferAttribute; uv: BufferAttribute };
    const [dx, dz] = [Math.cos(turn), -Math.sin(turn)];
    const [left, top] = [(nations.indexOf(country) * cellWide + 2) / sheetWide, 1 - ((Math.abs(id * 7) % perNation) * cellHigh + 2) / sheetHigh];
    const [right, low] = [left + (cellWide - 4) / sheetWide, top - (cellHigh - 4) / sheetHigh];
    for (const [ahead, up] of places[prop] ?? []) {
      if (this.count >= this.room) return;
      const way = Math.sign(ahead);
      // To the right for somebody who stands in front of it
      const [rx, rz] = [dz * way * (wide / 2), -dx * way * (wide / 2)];
      const [mx, mz] = [x + dx * ahead, z + dz * ahead];
      ([[-1, -1, left, low], [1, -1, right, low], [1, 1, right, top], [-1, 1, left, top]] as const).forEach(([a, b, u, v], k) => {
        position.setXYZ(this.count * 4 + k, mx + rx * a, y + up + (b * high) / 2, mz + rz * a);
        uv.setXY(this.count * 4 + k, u, v);
      });
      this.count++;
    }
  }

  finish(): void {
    const { geometry } = this.mesh;
    geometry.setDrawRange(0, this.count * 6);
    this.mesh.visible = this.count > 0;
    for (const name of ['position', 'uv']) geometry.getAttribute(name).needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}
