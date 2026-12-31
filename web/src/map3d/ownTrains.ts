import { BoxGeometry, type BufferGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, type Material, Matrix4 } from 'three';
import { carsAt, cornerAt, engineLong, wagonLong, type Way } from '../lines/way';
import type { TrainOnLand } from '../map/land';
import { join } from '../ride/scene/shapes';

// The own trains of the game on their line. Quick models: a locomotive in the colour of the company, and wagons with one container for each load.

const box = (w: number, h: number, d: number, x: number, y: number, z = 0) => new BoxGeometry(w, h, d).toNonIndexed().translate(x, y + h / 2, z);
const wheels = (xs: readonly number[]): [BufferGeometry, string][] => xs.map((x) => [box(2.6, 0.95, 2.3, x, 0.05), '#1f2326']);
const shapes = {
  engine: (): BufferGeometry => join([
    [box(17.6, 0.6, 2.9, 0, 0.9), '#33393e'], [box(17.2, 2.3, 2.9, 0, 1.4), '#ffffff'], [box(15.4, 0.9, 2.7, 0, 3.6), '#f1ede4'],
    [box(17.3, 0.35, 2.94, 0, 2), '#f1ede4'], [box(0.12, 0.95, 2.4, 7.72, 3.55), '#1b2730'], [box(0.12, 0.95, 2.4, -7.72, 3.55), '#1b2730'],
    [box(0.14, 0.3, 0.4, 8.62, 1.75, 0.95), '#fff3c4'], [box(0.14, 0.3, 0.4, 8.62, 1.75, -0.95), '#fff3c4'],
    [box(9, 0.3, 1.8, 0, 4.5), '#5a6066'], [box(0.12, 1.1, 0.12, 4.6, 4.7), '#3a4045'], [box(0.2, 0.08, 1.9, 4.6, 5.8), '#3a4045'], ...wheels([-6.4, -3.8, 3.8, 6.4]),
  ]),
  flat: (): BufferGeometry => join([[box(15, 0.42, 2.6, 0, 0.95), '#4a4f54'], [box(15.8, 0.25, 0.5, 0, 0.85), '#2b3034'], ...wheels([-5.6, -3.4, 3.4, 5.6])]),
  load: (): BufferGeometry => join([[box(13.4, 2.7, 2.5, 0, 1.4), '#ffffff'], [box(13.45, 0.12, 2.54, 0, 1.4), '#c9ced2'], [box(13.45, 0.12, 2.54, 0, 3.98), '#c9ced2'], ...[-5.4, -2.7, 0, 2.7, 5.4].map((x): [BufferGeometry, string] => [box(0.12, 2.6, 2.56, x, 1.42), '#d9dde0'])]),
};
/** So many trains with 20 wagons can be seen at once, and from so far away, in metres. */
const [mostTrains, seenFrom] = [3, 9000];
const matrix = new Matrix4();
const colour = new Color();

export interface Rails {
  toLand: (at: readonly [number, number]) => { x: number; z: number };
  heightAt: (x: number, z: number) => number | null;
  /** The height of a bridge or of a tunnel, where the rails do not lie on the land. */
  deckAt: (x: number, z: number) => number | null;
  base: { x: number; z: number };
  middle: { x: number; z: number };
}

export class OwnTrains {
  readonly group = new Group();
  private meshes: Record<keyof typeof shapes, InstancedMesh>;
  /** The corners of a line on the land. */
  private ways = new WeakMap<Way, { x: number; z: number }[]>();

  constructor(material: Material) {
    const many = (kind: keyof typeof shapes, count: number) => {
      const mesh = new InstancedMesh(shapes[kind](), material, count);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.setColorAt(0, colour);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    this.meshes = { engine: many('engine', mostTrains), flat: many('flat', mostTrains * 20), load: many('load', mostTrains * 20) };
  }

  /** Puts them on their rails, and says where they are, so that barriers close and no other train drives there. The first spots are ahead of a train that moves. */
  show(trains: readonly TrainOnLand[], { toLand, heightAt, deckAt, base, middle }: Rails): { x: number; z: number }[] {
    const counts = { engine: 0, flat: 0, load: 0 };
    const spots: { x: number; z: number }[] = [];
    for (const { way, head, isBack, paint, loads } of trains) {
      let corners = this.ways.get(way);
      if (!corners) this.ways.set(way, corners = way.points.map(toLand));
      const on = corners;
      const at = (meters: number) => {
        const [i, t] = cornerAt(way, meters);
        const [a, b] = [on[i]!, on[i + 1] ?? on[i]!];
        return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
      };
      const now = head(0);
      const cars = carsAt(way, now, loads.length, isBack);
      const first = at(cars[0]!);
      if (Math.hypot(first.x - middle.x, first.z - middle.z) > seenFrom) continue;
      const ahead = isBack ? -1 : 1;
      // As far as it comes in the next six seconds
      const soon = Math.min(900, Math.abs(head(6000) - now));
      for (let far = 25; far < soon + 25 && soon > 1; far += 25) spots.push(at(cars[0]! + ahead * (engineLong / 2 + far)));
      const put = (kind: keyof typeof shapes, meters: number, half: number, tone: string) => {
        const mesh = this.meshes[kind];
        if (counts[kind] >= mesh.instanceMatrix.count) return;
        const [a, b] = [at(meters + ahead * half), at(meters - ahead * half)];
        const [ya, yb] = [a, b].map((p) => deckAt(p.x, p.z) ?? heightAt(p.x, p.z)) as [number | null, number | null];
        if (ya === null || yb === null) return;
        const long = Math.hypot(a.x - b.x, a.z - b.z);
        if (long < 0.5) return;
        const [dx, dz, up] = [(a.x - b.x) / long, (a.z - b.z) / long, (ya - yb) / long];
        matrix.set(dx, 0, -dz, (a.x + b.x) / 2 - base.x, up, 1, 0, (ya + yb) / 2 + 0.15, dz, 0, dx, (a.z + b.z) / 2 - base.z, 0, 0, 0, 1);
        mesh.setMatrixAt(counts[kind], matrix);
        mesh.setColorAt(counts[kind]++, colour.set(tone));
      };
      put('engine', cars[0]!, 6, paint);
      spots.push(first);
      cars.slice(1).forEach((meters, i) => {
        put('flat', meters, wagonLong * 0.33, '#ffffff');
        put('load', meters, wagonLong * 0.33, loads[i]!);
        spots.push(at(meters));
      });
    }
    for (const [kind, mesh] of Object.entries(this.meshes) as [keyof typeof shapes, InstancedMesh][]) {
      mesh.count = counts[kind];
      mesh.visible = counts[kind] > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    return spots;
  }

  dispose(): void {
    for (const mesh of Object.values(this.meshes)) { mesh.geometry.dispose(); mesh.dispose(); }
  }
}
