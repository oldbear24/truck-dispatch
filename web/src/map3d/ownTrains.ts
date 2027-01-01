import { BoxGeometry, type BufferGeometry, Color, CylinderGeometry, DynamicDrawUsage, Euler, Group, InstancedMesh, type Material, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { carsAt, cornerAt, engineLong, wagonLong, type Way } from '../lines/way';
import type { TrainOnLand } from '../map/land';
import { cruise, heightAt as flightAt, leanOf, noseAt } from '../lines/flight';
import { join } from '../ride/scene/shapes';

// The own trains, boats and planes of the game on their lines. Quick models: a locomotive in the colour of the company, and wagons with one container for each load.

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
  // A river barge: the hold in front, the house with the bridge at the back. Containers come on top of it.
  hull: (): BufferGeometry => join([
    [box(78, 2.6, 9.6, 0, -0.9), '#2c3f52'], [box(78.2, 0.5, 9.8, 0, 1.6), '#b33a2f'], [box(60, 1.2, 8.4, 6, 2), '#566270'], [box(5, 1.6, 6, 40, -0.4), '#2c3f52'],
    [box(9, 3, 7.6, -31, 2), '#f3efe6'], [box(5.4, 2.4, 6.2, -32, 5), '#f3efe6'], [box(5.5, 1, 6.3, -31.9, 5.8), '#26333d'], [box(0.3, 5, 0.3, -34, 7.4), '#8c959c'], [box(4, 1, 0.3, 35, 2.1, 4.2), '#d9dde0'], [box(4, 1, 0.3, 35, 2.1, -4.2), '#d9dde0'],
  ]),
  /** What wears the colour of the company on a boat. */
  funnel: (): BufferGeometry => join([[box(6.2, 0.5, 7, -32, 7.4), '#ffffff'], [box(2, 2.6, 2.2, -36.6, 5), '#ffffff']]),
  // A small cargo plane with two propellers. It looks along X, and its wheels stand at 0.
  body: (): BufferGeometry => join([
    [new CylinderGeometry(1.35, 1.35, 17, 10).toNonIndexed().rotateZ(Math.PI / 2).translate(0.5, 2.4, 0), '#f4f6f7'], [new CylinderGeometry(0.45, 1.35, 3.2, 10).toNonIndexed().rotateZ(-Math.PI / 2).translate(10.6, 2.3, 0), '#f4f6f7'],
    [new CylinderGeometry(1.35, 0.35, 5, 10).toNonIndexed().rotateZ(-Math.PI / 2).translate(-10.5, 2.8, 0), '#f4f6f7'], [box(1.6, 0.8, 1.9, 9.4, 2.75), '#22303a'],
    [box(3, 0.32, 25, 0.8, 3.75), '#dfe4e8'], [box(3.6, 1, 1.1, 2.4, 3.2, 4.4), '#c3cad0'], [box(3.6, 1, 1.1, 2.4, 3.2, -4.4), '#c3cad0'], [box(0.16, 3.6, 0.3, 4.4, 1.9, 4.4), '#2b3136'], [box(0.16, 3.6, 0.3, 4.4, 1.9, -4.4), '#2b3136'],
    [box(0.16, 0.3, 3.6, 4.4, 3.55, 4.4), '#2b3136'], [box(0.16, 0.3, 3.6, 4.4, 3.55, -4.4), '#2b3136'], [box(0.8, 1.2, 0.4, 7.6, 0), '#2b3136'], [box(0.9, 1.4, 0.4, -0.6, 0, 1.7), '#2b3136'], [box(0.9, 1.4, 0.4, -0.6, 0, -1.7), '#2b3136'],
  ]),
  /** What wears the colour of the company on a plane. */
  tail: (): BufferGeometry => join([[box(2.8, 4.2, 0.34, -11.6, 3.4), '#ffffff'], [box(2.2, 0.26, 9, -12.2, 7.4), '#ffffff'], [box(16, 0.5, 2.78, 0.6, 1.75), '#ffffff'], [box(1.6, 0.36, 2.4, 0.8, 3.76, 12), '#ffffff'], [box(1.6, 0.36, 2.4, 0.8, 3.76, -12), '#ffffff']]),
  load: (): BufferGeometry => join([[box(13.4, 2.7, 2.5, 0, 1.4), '#ffffff'], [box(13.45, 0.12, 2.54, 0, 1.4), '#c9ced2'], [box(13.45, 0.12, 2.54, 0, 3.98), '#c9ced2'], ...[-5.4, -2.7, 0, 2.7, 5.4].map((x): [BufferGeometry, string] => [box(0.12, 2.6, 2.56, x, 1.42), '#d9dde0'])]),
};
/** So many trains with 20 wagons can be seen at once, and from so far away, in metres. */
const [mostTrains, seenFrom] = [3, 9000];
/** Three containers side by side and four behind each other, in two layers. */
const onDeck = 24;
/** From far away a plane would be a dot, so it is larger than in reality. */
const planeSize = 1.7;
const matrix = new Matrix4();
const colour = new Color();

export interface Rails {
  toLand: (at: readonly [number, number]) => { x: number; z: number };
  heightAt: (x: number, z: number) => number | null;
  /** The height of a bridge or of a tunnel, where the rails do not lie on the land. */
  deckAt: (x: number, z: number) => number | null;
  base: { x: number; z: number };
  middle: { x: number; z: number };
  /** How high the camera is over the land. A plane always flies well below it, or nobody would see it. */
  high: number;
}

export class OwnTrains {
  readonly group = new Group();
  private meshes: Record<keyof typeof shapes, InstancedMesh>;
  /** The shadow of a plane on the land. */
  private shade: InstancedMesh;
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
    this.meshes = { engine: many('engine', mostTrains), flat: many('flat', mostTrains * 20), load: many('load', mostTrains * 20 + 3 * onDeck), hull: many('hull', 3), funnel: many('funnel', 3), body: many('body', 3), tail: many('tail', 3) };
    this.shade = new InstancedMesh(new BoxGeometry(1, 0.02, 1), new MeshBasicMaterial({ color: '#10161c', transparent: true, opacity: 0.28, depthWrite: false }), 3);
    this.shade.frustumCulled = false;
    this.shade.count = 0;
    this.group.add(this.shade);
  }

  /** Puts them on their rails, and says where they are, so that barriers close and no other train drives there. The first spots are ahead of a train that moves. */
  show(trains: readonly TrainOnLand[], { toLand, heightAt, deckAt, base, middle, high }: Rails): { x: number; z: number }[] {
    const counts = { engine: 0, flat: 0, load: 0, hull: 0, funnel: 0, body: 0, tail: 0 };
    let shades = 0;
    const spots: { x: number; z: number }[] = [];
    for (const { kind, way, head, isBack, paint, loads } of trains) {
      let corners = this.ways.get(way);
      if (!corners) this.ways.set(way, corners = way.points.map(toLand));
      const on = corners;
      const at = (meters: number) => {
        const [i, t] = cornerAt(way, meters);
        const [a, b] = [on[i]!, on[i + 1] ?? on[i]!];
        return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
      };
      const now = head(0);
      if (kind !== 'train') {
        const here = at(now);
        if (Math.hypot(here.x - middle.x, here.z - middle.z) > seenFrom) continue;
        const dirAt = (meters: number, reach: number) => {
          const [a, b] = [at(Math.max(0, meters - reach)), at(Math.min(way.meters, meters + reach))];
          const long = Math.hypot(b.x - a.x, b.z - a.z) || 1;
          const way1 = isBack ? -1 : 1;
          return Math.atan2((-(b.z - a.z) / long) * way1, ((b.x - a.x) / long) * way1);
        };
        const ground = heightAt(here.x, here.z);
        if (ground === null) continue;
        const reach = kind === 'boat' ? 60 : 250;
        const turn = dirAt(now, reach);
        const put = (part: keyof typeof shapes, place: Matrix4, tone: string) => {
          const mesh = this.meshes[part];
          if (counts[part] >= mesh.instanceMatrix.count) return;
          mesh.setMatrixAt(counts[part], place);
          mesh.setColorAt(counts[part]++, colour.set(tone));
        };
        if (kind === 'boat') {
          const place = new Matrix4().compose(new Vector3(here.x - base.x, ground + 0.6, here.z - base.z), new Quaternion().setFromEuler(new Euler(0, turn, 0)), new Vector3(1, 1, 1));
          put('hull', place, '#ffffff');
          put('funnel', place, paint);
          // From the front to the back, first the lower layer
          loads.slice(0, onDeck).forEach((tone, i) => put('load', place.clone().multiply(new Matrix4().makeTranslation(28 - Math.floor((i % 12) / 3) * 14, 1.9 + Math.floor(i / 12) * 2.75, ((i % 3) - 1) * 2.7)), tone));
        } else {
          const bend = dirAt(Math.min(way.meters, now + (isBack ? -400 : 400)), reach) - turn;
          const lean = flightAt(way, now) > 30 ? leanOf(Math.atan2(Math.sin(bend), Math.cos(bend)), 400) : 0;
          const size = planeSize;
          const place = new Matrix4().compose(new Vector3(here.x - base.x, ground + 0.3 + flightAt(way, now) * Math.min(1, (high * 0.36) / cruise), here.z - base.z), new Quaternion().setFromEuler(new Euler(-lean, turn, noseAt(way, now, isBack), 'YZX')), new Vector3(size, size, size));
          put('body', place, '#ffffff');
          put('tail', place, paint);
          if (shades < 3) this.shade.setMatrixAt(shades++, new Matrix4().compose(new Vector3(here.x - base.x, ground + 0.5, here.z - base.z), new Quaternion().setFromEuler(new Euler(0, turn, 0)), new Vector3(20 * size, 1, 6 * size)));
        }
        continue;
      }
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
    this.shade.count = shades;
    this.shade.visible = shades > 0;
    this.shade.instanceMatrix.needsUpdate = true;
    return spots;
  }

  dispose(): void {
    for (const mesh of [...Object.values(this.meshes), this.shade]) { mesh.geometry.dispose(); mesh.dispose(); }
    (this.shade.material as MeshBasicMaterial).dispose();
  }
}
