import { BoxGeometry, BufferGeometry, Color, DynamicDrawUsage, Float32BufferAttribute, Group, InstancedMesh, type Material, type Matrix4 } from 'three';
import { type CarrierKind, type CarrierLook, modelIn, plainLook } from '../garage/carriers/look';
import { join } from '../ride/scene/shapes';
import { addJet } from './airfields';
import type { SolidBuilder } from './solid';

// Planes, trains and boats of others, for which an own one waits. There can be many, so each kind is one drawing with a colour of its own for every piece.

const box = (w: number, h: number, d: number, x: number, y: number, z = 0) => new BoxGeometry(w, h, d).toNonIndexed().translate(x, y + h / 2, z);

/** The faces of a parked jet: those with the colour of its company, or all the others. */
function jet(isPaint: boolean): BufferGeometry {
  const facesOf = (luck: number) => {
    const faces: { corners: readonly number[]; colour: readonly number[] }[] = [];
    const to = { face: (corners: readonly number[], colour: readonly number[]) => void faces.push({ corners, colour }) };
    addJet(to as unknown as SolidBuilder, { x: 0, z: 0, turn: 0, isSmall: false, luck }, 0);
    return faces;
  };
  // What differs between two jets that are only painted differently is the paint. The lucks are for a white body in both.
  const [one, other] = [facesOf(0.0012), facesOf(0.0022)];
  const [position, color]: [number[], number[]] = [[], []];
  one.forEach(({ corners, colour }, i) => {
    if (colour.some((c, k) => Math.abs(c - other[i]!.colour[k]!) > 0.004) !== isPaint) return;
    const at = (k: number) => corners.slice(k * 3, k * 3 + 3);
    for (let k = 2; k < corners.length / 3; k++) for (const point of [at(0), at(k - 1), at(k)]) { position.push(...point); color.push(...(isPaint ? [1, 1, 1] : colour)); }
  });
  const shape = new BufferGeometry();
  shape.setAttribute('position', new Float32BufferAttribute(position, 3));
  shape.setAttribute('color', new Float32BufferAttribute(color, 3));
  shape.setAttribute('uv', new Float32BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
  shape.computeVertexNormals();
  return shape;
}

const shapes = {
  jet: () => jet(false),
  tail: () => jet(true),
  loco: () => join([[box(17, 3, 2.9, 0, 1), '#ffffff'], [box(15, 0.4, 2.2, 0, 4), '#5a6066'], [box(0.1, 1, 2.3, 8.5, 2.6), '#1f272e'], [box(0.1, 1, 2.3, -8.5, 2.6), '#1f272e'], [box(17.1, 0.5, 2.95, 0, 1.2), '#e9ecee'], [box(14, 0.9, 2.2, 0, 0.1), '#22262a']]),
  coach: () => join([[box(25, 2.7, 2.85, 0, 1.1), '#ffffff'], [box(23, 0.95, 2.9, 0, 2.35), '#25303a'], [box(25.05, 0.35, 2.92, 0, 1.25), '#e9ecee'], [box(24.6, 0.35, 2.4, 0, 3.8), '#a7adb1'], [box(20, 0.9, 2.2, 0, 0.2), '#22262a']]),
  wagon: () => join([[box(13.4, 2.4, 2.8, 0, 1.2), '#ffffff'], [box(13, 0.2, 2.4, 0, 3.6), '#4d4a45'], [box(13.6, 0.4, 2.5, 0, 0.8), '#33373a'], [box(11, 0.8, 2.2, 0, 0.05), '#22262a']]),
  // Her bow points to X, and the water is at 0.
  barge: () => join([
    [box(66, 2.5, 9, -2, -0.9), '#ffffff'], [box(5, 2.3, 6.4, 33.4, -0.7), '#ffffff'], [box(3.4, 2.1, 3.4, 37.4, -0.5), '#ffffff'], [box(66.2, 0.5, 9.1, -2, 1.3), '#d9dee2'],
    [box(47, 0.9, 7.4, 4, 1.7), '#7c868e'], ...[-14, -2, 10, 22].map((x): [BufferGeometry, string] => [box(11.4, 0.5, 7.6, x, 2.5), '#a9b2b9']),
    [box(9, 2.6, 7, -28, 1.7), '#eef1f3'], [box(5, 2.3, 5.4, -27, 4.3), '#eef1f3'], [box(5.1, 0.9, 5.5, -26.9, 5.1), '#25303a'], [box(5.6, 0.3, 6, -27, 6.6), '#c4ccd2'], [box(0.3, 3.4, 0.3, 35, 1.6), '#5a6066'],
  ]),
  // A ferry for trucks, 218 m long, with her open deck at the stern.
  ferry: () => join([
    [box(196, 9, 30, -8, -1), '#1f4f7c'], [box(14, 9, 22, 96, -1), '#1f4f7c'], [box(9, 8, 12, 106, 0), '#1f4f7c'], [box(197, 1.2, 30.2, -8, 8), '#d9a441'],
    [box(196, 5, 29.6, -8, 9.2), '#f4f6f6'], [box(12, 5, 21, 95, 9.2), '#f4f6f6'], [box(92, 10, 28, 38, 14.2), '#f4f6f6'], [box(92.3, 1.3, 28.2, 38, 17), '#25303a'], [box(92.3, 1.3, 28.2, 38, 21), '#25303a'],
    [box(60, 7, 24, 46, 24.2), '#eef1f3'], [box(16, 4, 31, 72, 27), '#eef1f3'], [box(0.4, 2, 29, 80.2, 28.4), '#25303a'], [box(11, 12, 8, 10, 24.2), '#1f4f7c'], [box(11.2, 2, 8.2, 10, 31), '#d9a441'],
    ...[-96, -80, -64, -48, -32].flatMap((x, i) => [-9, 0, 9].map((z, k): [BufferGeometry, string] => [box(13, 3.4, 2.6, x, 14.2, z), ['#e9ecee', '#b5452c', '#3f8f5a', '#2f6fb0', '#d8b23a'][(i * 3 + k) % 5]!])),
  ]),
};
type Shape = keyof typeof shapes;
const most: Record<Shape, number> = { jet: 24, tail: 24, loco: 12, coach: 64, wagon: 120, barge: 12, ferry: 6 };

/** The colours of companies that are not in the game. */
const paints = ['#2f6fb0', '#c9402f', '#3f8f5a', '#e08a2c', '#1f3f73', '#7a4b8c', '#2a9aa0', '#d8b23a'] as const;
export const paintOf = (look: number): string => paints[Math.abs(Math.floor(look)) % paints.length]!;
const modelOf: Readonly<Record<string, string>> = { passenger: 'rail_1', freight: 'rail_2', airliner: 'air_2', barge: 'river_1', freighter: 'sea_1' };
/** Somebody who rides along with one of others sees it from near by, so it gets a whole model then. A carrier of a player has its own. */
export function lookOfOther(kind: CarrierKind, model: string, look: number): CarrierLook {
  const paint = paintOf(look);
  return { ...plainLook[kind], model: modelIn(kind, modelOf[model] ?? model), ...(kind === 'plane' ? { main: '#f4f6f7', second: paint } : { main: paint, second: '#e9ecee' }), name: '', company: '', registration: '' };
}
/** How many coaches or wagons a train of others has, and how long each one is, in metres. */
export const carsOf = (model: string, look: number): { shape: 'coach' | 'wagon'; count: number; long: number } => (isGoods(model) ? { shape: 'wagon', count: 14 + (Math.abs(look) % 9), long: 14.9 } : { shape: 'coach', count: 5 + (Math.abs(look) % 4), long: 26.2 });
const isGoods = (model: string) => /goods|freight|cargo/.test(model);
const freights = ['#8a4a38', '#5d6a5c', '#6f7b88', '#9a7a4c', '#4f5f73'];
/** The colour of a car of a train: those with people are all the same, and wagons are mixed. */
export const carPaint = (model: string, look: number, i: number): string => (isGoods(model) ? freights[Math.abs(look + i * 3 + (i >> 2)) % freights.length]! : paintOf(look));

const colour = new Color();

export class Others {
  readonly group = new Group();
  private meshes = new Map<Shape, InstancedMesh>();

  constructor(private material: Material) {}

  /** A shape is only made when somebody is there who needs it. */
  private meshOf(shape: Shape): InstancedMesh {
    let mesh = this.meshes.get(shape);
    if (mesh) return mesh;
    mesh = new InstancedMesh(shapes[shape](), this.material, most[shape]);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.setColorAt(0, colour);
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.group.add(mesh);
    this.meshes.set(shape, mesh);
    return mesh;
  }

  begin(): void { for (const mesh of this.meshes.values()) mesh.count = 0; }
  put(shape: Shape, place: Matrix4, paint: string): void {
    const mesh = this.meshOf(shape);
    if (mesh.count >= most[shape]) return;
    mesh.setMatrixAt(mesh.count, place);
    mesh.setColorAt(mesh.count++, colour.set(paint));
  }
  end(): void {
    for (const mesh of this.meshes.values()) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  dispose(): void { for (const mesh of this.meshes.values()) { mesh.geometry.dispose(); mesh.dispose(); } }
}
