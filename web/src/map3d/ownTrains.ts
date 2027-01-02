import { BoxGeometry, type BufferGeometry, Color, DynamicDrawUsage, Euler, Group, InstancedMesh, type Material, Matrix4, MeshBasicMaterial, Quaternion, Shape, ShapeGeometry, Vector2, Vector3 } from 'three';
import { carsAt, cornerAt, engineLong, trainLong, wagonLong, type Way } from '../lines/way';
import type { TrainOnLand } from '../map/land';
import { secondTrackAt } from '../lines/ground';
import { cruise, heightAt as flightAt, leanOf, noseAt } from '../lines/flight';
import { buildWagon, createCarrier } from '../garage/carriers/build';
import { type CarrierLook, heldOn } from '../garage/carriers/look';
import { bridgeLift } from '../garage/carriers/river';
import { type WagonKind, wagonPaint } from '../garage/carriers/wagons';
import type { Model } from '../garage/models/model';
import { planeSizeAt } from './faraway';
import { join } from '../ride/scene/shapes';
import { Ride } from './seat';
import { headStart, metersTo, Mooring, type Quay } from './mooring';
import { carPaint, carsOf, lookOfOther, Others, paintOf } from './others';

// The own trains, boats and planes of the game on their lines, with the models that their pages show. Wagons and containers are simpler, because there are many.

const box = (w: number, h: number, d: number, x: number, y: number, z = 0) => new BoxGeometry(w, h, d).toNonIndexed().translate(x, y + h / 2, z);
const empty = (kind: WagonKind) => (): BufferGeometry => buildWagon({ kind, paint: wagonPaint[kind], load: null, number: '' }, true).body.build();
const shapes = {
  flat: empty('container'), open: empty('open'), closed: empty('closed'), cooled: empty('cooled'),
  /** What lies in an open wagon, as a low hill. */
  heap: (): BufferGeometry => join([[box(14.2, 0.95, 2.5, 0, 1.6), '#ffffff'], [box(12, 0.35, 1.9, 0, 2.55), '#f2f2f2'], [box(8.5, 0.25, 1.2, 0.6, 2.9), '#ffffff']]),
  /** A sign with the colour of the freight on both sides of a closed one. */
  label: (): BufferGeometry => join([[box(2.2, 0.9, 2.86, -3, 2.3), '#ffffff']]),
  load: (): BufferGeometry => join([[box(13.4, 2.7, 2.5, 0, 1.4), '#ffffff'], [box(13.45, 0.12, 2.54, 0, 1.38), '#c9ced2'], [box(13.45, 0.16, 2.54, 0, 3.98), '#c9ced2'], ...[-5.4, -2.7, 0, 2.7, 5.4].map((x): [BufferGeometry, string] => [box(0.12, 2.6, 2.56, x, 1.42), '#d9dde0'])]),
};
/** What a plane looks like from straight below: the nose, the right wing, the tail, and the same on the left. One piece, so that nothing in it is darker. */
const outline = (): BufferGeometry => {
  const half: [number, number][] = [[9.9, 0], [9.2, 0.7], [7.6, 1.25], [3.6, 1.35], [3.2, 5], [2.7, 13.6], [1.3, 13.6], [0.6, 5], [0.3, 1.35], [-5, 1.1], [-8.4, 0.55], [-8.5, 3.9], [-9.9, 3.9], [-10.2, 0]];
  const all = [...half, ...half.slice(1, -1).reverse().map(([x, z]): [number, number] => [x, -z])];
  return new ShapeGeometry(new Shape(all.map(([x, z]) => new Vector2(x, z)))).rotateX(-Math.PI / 2);
};
/** So many trains with 20 wagons can be seen at once, and from so far away, in metres. */
const [mostTrains, mostWagons, seenFrom] = [3, 32, 9000];
/** A wagon on the map: what stands on the rails, and what shows its freight. */
const wagonShapes: Partial<Record<WagonKind, readonly [keyof typeof shapes, keyof typeof shapes]>> = { container: ['flat', 'load'], open: ['open', 'heap'], closed: ['closed', 'label'], cooled: ['cooled', 'label'] };
/** So many planes have a shadow. */
const mostShades = 20;
/** How high a boat swims, in metres. Empty, one sees the red paint of its bottom, and with all its freight only the side. */
export const floatOf = (loads: number): number => 0.5 - 0.85 * Math.min(1, loads / 40);
const matrix = new Matrix4();
const colour = new Color();

export interface Rails {
  toLand: (at: readonly [number, number]) => { x: number; z: number };
  heightAt: (x: number, z: number) => number | null;
  /** The height of a bridge or of a tunnel, where the rails do not lie on the land. */
  deckAt: (x: number, z: number) => number | null;
  base: { x: number; z: number };
  middle: { x: number; z: number };
  /**
   * The height of the land below the one that is ridden, as long as nobody knows it. Null while it is worth waiting for it.
   * The land is ordered around the seat, and the seat needs the height of the land. So something that is quicker than its land would never get one.
   */
  unknown?: number | null;
  /** How high the camera is over the land. A plane always flies well below it, or nobody would see it. */
  high: number;
  /** The camera, seen from `base`. */
  eye: { x: number; y: number; z: number };
  lamps: number;
  /** Where the edge of a quay is, when the land has found one. */
  berthAt: (id: string) => Quay | null;
  /** Since the last picture. */
  seconds: number;
}

export class OwnTrains {
  readonly group = new Group();
  private meshes: Record<keyof typeof shapes, InstancedMesh>;
  /** The shadow of a plane on the land. */
  private shade: InstancedMesh;
  /** One model for each carrier near by. It is made again when it looks different. */
  private models = new Map<string, { key: string; model: Model; isUsed: boolean }>();
  private isBusy = false;
  /** The one on which somebody rides along, such as "train 3", and where it is now, seen from `base`. */
  ridden: string | null = null;
  place: Matrix4 | null = null;
  /** How much higher the bridge of a boat is than without freight. */
  lift = 0;
  private ride = new Ride();
  /** The height of the land below the one that is ridden, as it was known last. */
  private known: { of: string; high: number } | null = null;
  private moorings = new Map<string, Mooring>();
  private others: Others;
  /** How far the cranes are from each stop, in metres along the line. */
  private cranes = new Map<string, number>();

  private modelOf(id: string, look: CarrierLook, isFlying: boolean): Model | null {
    const key = JSON.stringify([look, isFlying]);
    const old = this.models.get(id);
    if (old?.key === key || (old && this.isBusy)) { old.isUsed = true; return old.model; }
    // A model needs some time, so there is only one new one in each picture.
    if (this.isBusy) return null;
    this.isBusy = true;
    old?.model.dispose();
    const model = createCarrier(look, isFlying);
    model.group.matrixAutoUpdate = false;
    // The shadows of the land stand still, so nothing that moves is in them.
    model.group.traverse((o) => { o.castShadow = false; });
    this.group.add(model.group);
    this.models.set(id, { key, model, isUsed: true });
    return model;
  }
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
    this.meshes = Object.fromEntries((Object.keys(shapes) as (keyof typeof shapes)[]).map((kind) => [kind, many(kind, mostTrains * mostWagons)])) as Record<keyof typeof shapes, InstancedMesh>;
    this.others = new Others(material);
    this.group.add(this.others.group);
    this.shade = new InstancedMesh(outline(), new MeshBasicMaterial({ color: '#10161c', transparent: true, opacity: 0.28, depthWrite: false }), mostShades);
    this.shade.frustumCulled = false;
    this.shade.count = 0;
    this.group.add(this.shade);
  }

  /** Puts them on their rails, and says where they are, so that barriers close and no other train drives there. The first spots are ahead of a train that moves. */
  show(trains: readonly TrainOnLand[], { toLand, heightAt, deckAt, base, middle, unknown = null, high, eye, lamps, berthAt, seconds }: Rails): { x: number; z: number }[] {
    const counts = Object.fromEntries(Object.keys(shapes).map((kind) => [kind, 0])) as Record<keyof typeof shapes, number>;
    this.isBusy = false;
    this.others.begin();
    for (const own of this.models.values()) own.isUsed = false;
    this.place = null;
    const stand = (id: string, look: CarrierLook, isFlying: boolean, place: Matrix4) => {
      if (id === this.ridden) {
        // Who rides along sees every small jerk, so its way is made smooth, and the model goes the same way.
        const [spot, turn, size] = [new Vector3(), new Quaternion(), new Vector3()];
        place.decompose(spot, turn, size);
        const { x: lean, y, z: up } = new Euler().setFromQuaternion(turn, 'YZX');
        const soft = this.ride.smooth({ turn: y, y: spot.y, up, lean }, seconds);
        place = new Matrix4().compose(spot.setY(soft.y), turn.setFromEuler(new Euler(soft.lean, soft.turn, soft.up, 'YZX')), size);
        this.place = place;
        this.lift = id.startsWith('boat') && (look.model ?? 'river_1') === 'river_1' ? bridgeLift(heldOn(look.loads ?? []).length) : id.startsWith('boat') && look.model === 'river_2' && !look.loads?.length ? -1.6 : 0;
      }
      const model = this.modelOf(id, look, isFlying);
      if (!model) return;
      model.group.matrix.copy(place);
      model.group.matrixWorldNeedsUpdate = true;
      model.setLamps(lamps);
    };
    // On a slow device, its land can come late. Then it goes on at the last height, because without a place the seat would be lost for good.
    const groundOf = (id: string, high: number | null): number | null => {
      if (id !== this.ridden) return high;
      if (high !== null) this.known = { of: id, high };
      return high ?? (this.known?.of === id ? this.known.high : unknown);
    };
    let shades = 0;
    const rows = new Map<string, number>();
    const spots: { x: number; z: number }[] = [];
    for (const { id, kind, way, head, isBack, look, loads, wagons, berths, other, line } of trains) {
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
        // A parked plane stands on the runway with its tail, too, and not with half of it in the grass.
        const here = at(kind === 'plane' && !way.isGround ? Math.max(Math.min(60, way.meters / 2), Math.min(way.meters - Math.min(60, way.meters / 2), now)) : now);
        const isRidden = this.ridden === `${kind} ${id}`;
        if (!isRidden && Math.hypot(here.x - middle.x, here.z - middle.z) > seenFrom) continue;
        const dirAt = (meters: number, reach: number) => {
          // While it is pushed back, its nose still points to its stand.
          const isPushed = meters < (way.push ?? 0);
          const [low, high] = [isPushed ? 0 : way.push ?? 0, isPushed ? way.push! : way.meters];
          const [a, b] = [at(Math.max(low, meters - reach)), at(Math.min(high, meters + reach))];
          const long = Math.hypot(b.x - a.x, b.z - a.z) || 1;
          const way1 = isBack !== isPushed ? -1 : 1;
          return Math.atan2((-(b.z - a.z) / long) * way1, ((b.x - a.x) / long) * way1);
        };
        // Far from the coast, nobody knows the height of the land, because there is none.
        const ground = groundOf(`${kind} ${id}`, heightAt(here.x, here.z)) ?? (other?.model === 'ferry' || kind === 'ship' ? 0 : null);
        if (ground === null) continue;
        const isAfloat = kind === 'boat' || kind === 'ship';
        const reach = way.isGround ? 9 : isAfloat ? 60 : 250;
        const turn = dirAt(now, reach);
        if (isAfloat) {
          // Near a stop, it comes to the quay there. The bow points to where it goes, or to where it goes next.
          let pose = { ...here, turn };
          for (const [end, id2] of (berths ?? []).entries()) {
            const quay = berthAt(id2);
            const gone = end ? way.meters - now : now;
            if (!quay || gone > 1500) continue;
            const key = `${id2} ${quay.x} ${quay.z}`;
            let mooring = this.moorings.get(key);
            if (!mooring) this.moorings.set(key, mooring = new Mooring(end ? (m) => at(way.meters - m) : at, way.meters, quay, kind === 'ship' ? 5 : 0));
            if (!mooring.isNear(gone)) continue;
            const row = gone < 1 ? (rows.get(id2) ?? 0) : 0;
            if (gone < 1) rows.set(id2, row + 1);
            const at1 = mooring.poseOf(gone, row);
            // It comes in with its bow ahead, and turns round when it leaves.
            const isLeaving = gone < 1 || (end === 1) === isBack;
            pose = { x: at1.x, z: at1.z, turn: at1.turn + (isLeaving ? 0 : Math.PI) };
          }
          // From far away, the ships of others are barges, only larger.
          const large = kind === 'ship' && other && !isRidden ? 1.7 : 1;
          const place = new Matrix4().compose(new Vector3(pose.x - base.x, ground + floatOf(kind === 'ship' ? loads.length / 2 : loads.length), pose.z - base.z), new Quaternion().setFromEuler(new Euler(0, pose.turn, 0)), new Vector3(large, large, large));
          if (other && isRidden) stand(`${kind} ${id}`, lookOfOther(kind, other.model, other.look), false, place);
          else if (other?.model === 'ferry') this.others.put('ferry', place, '#ffffff');
          else if (other) this.others.put('barge', place, paintOf(other.look));
          else stand(`${kind} ${id}`, { ...look, loads }, false, place);
        } else {
          const bend = dirAt(Math.min(way.meters, now + (isBack ? -400 : 400)), reach) - turn;
          const lean = flightAt(way, now) > 30 ? leanOf(Math.atan2(Math.sin(bend), Math.cos(bend)), 400) : 0;
          // Who sits in it sees it in its real size and at its real height.
          const up = flightAt(way, now) * (isRidden ? 1 : Math.min(1, (high * 0.36) / cruise));
          const size = isRidden ? 1 : planeSizeAt(Math.hypot(here.x - base.x - eye.x, ground + up - eye.y, here.z - base.z - eye.z), up);
          const place = new Matrix4().compose(new Vector3(here.x - base.x, ground + 0.3 + up, here.z - base.z), new Quaternion().setFromEuler(new Euler(-lean, turn, noseAt(way, now, isBack), 'YZX')), new Vector3(size, size, size));
          if (other && isRidden) stand(`plane ${id}`, lookOfOther('plane', other.model, other.look), flightAt(way, now) > 25, place);
          else if (other) for (const shape of ['jet', 'tail'] as const) this.others.put(shape, place, shape === 'tail' ? paintOf(other.look) : '#ffffff');
          else stand(`plane ${id}`, look, flightAt(way, now) > 25, place);
          if (shades < mostShades) this.shade.setMatrixAt(shades++, new Matrix4().compose(new Vector3(here.x - base.x, ground + 0.5, here.z - base.z), new Quaternion().setFromEuler(new Euler(0, turn, 0)), new Vector3(size, 1, size)));
        }
        continue;
      }
      if (other) {
        const cars = carsOf(other.model, other.look);
        const ahead = isBack ? -1 : 1;
        const first = at(now);
        const isRidden = this.ridden === `train ${id}`;
        if (!isRidden && Math.hypot(first.x - middle.x, first.z - middle.z) > seenFrom) continue;
        const onTrack = (meters: number) => { const [p, a, b] = [at(meters), at(meters - 8), at(meters + 8)]; const k = secondTrackAt(meters, line) / (Math.hypot(b.x - a.x, b.z - a.z) || 1); return { x: p.x - (b.z - a.z) * k, z: p.z + (b.x - a.x) * k }; };
        const placeOn = (meters: number, half: number): Matrix4 | null => {
          if (meters < half || meters > way.meters - half) return null;
          const [a, b] = [onTrack(meters + ahead * half), onTrack(meters - ahead * half)];
          const [ya, yb] = [a, b].map((p) => groundOf(`train ${id}`, deckAt(p.x, p.z) ?? heightAt(p.x, p.z))) as [number | null, number | null];
          const long = Math.hypot(a.x - b.x, a.z - b.z);
          if (ya === null || yb === null || long < 0.5) return null;
          const [dx, dz] = [(a.x - b.x) / long, (a.z - b.z) / long];
          spots.push(onTrack(meters));
          return matrix.set(dx, 0, -dz, (a.x + b.x) / 2 - base.x, (ya - yb) / long, 1, 0, (ya + yb) / 2 + 0.15, dz, 0, dx, (a.z + b.z) / 2 - base.z, 0, 0, 0, 1);
        };
        const put = (shape: 'loco' | 'coach' | 'wagon', meters: number, half: number, paint: string) => { const place = placeOn(meters, half); if (place) this.others.put(shape, place, paint); };
        const front = isRidden ? placeOn(now - ahead * 9.5, 6) : null;
        if (front) stand(`train ${id}`, lookOfOther('train', other.model, other.look), false, front);
        else if (!isRidden) put('loco', now - ahead * 9.5, 6, paintOf(other.look));
        for (let i = 0; i < cars.count; i++) put(cars.shape, now - ahead * (19.5 + cars.long * (i + 0.5)), cars.long * 0.36, carPaint(other.model, other.look, i));
        continue;
      }
      // It stops below the cranes of its terminal, which are not always beside its stop.
      const long = trainLong(loads.length);
      const frontAt = (head: number): number => {
        let front = isBack ? Math.min(head, way.meters - long) : Math.max(head, long);
        for (const [end, id2] of (berths ?? []).entries()) {
          const gone = end ? way.meters - head : head;
          const site = gone < 2500 ? berthAt(id2) : null;
          if (!site) continue;
          const key = `${id2} ${site.x} ${site.z}`;
          let cranes = this.cranes.get(key);
          if (cranes === undefined) this.cranes.set(key, cranes = metersTo(end ? (m) => at(way.meters - m) : at, way.meters, site));
          front += (end ? -1 : 1) * headStart(cranes, long, gone);
        }
        return front;
      };
      const cars = carsAt(way, frontAt(now), loads.length, isBack);
      const first = at(cars[0]!);
      if (this.ridden !== `train ${id}` && Math.hypot(first.x - middle.x, first.z - middle.z) > seenFrom) continue;
      const ahead = isBack ? -1 : 1;
      // As far as it comes in the next six seconds
      const soon = Math.min(900, Math.abs(frontAt(head(6000)) - frontAt(now)));
      for (let far = 25; far < soon + 25 && soon > 1; far += 25) spots.push(at(cars[0]! + ahead * (engineLong / 2 + far)));
      const placeOn = (meters: number, half: number): Matrix4 | null => {
        const [a, b] = [at(meters + ahead * half), at(meters - ahead * half)];
        const [ya, yb] = [a, b].map((p) => groundOf(`train ${id}`, deckAt(p.x, p.z) ?? heightAt(p.x, p.z))) as [number | null, number | null];
        if (ya === null || yb === null) return null;
        const long = Math.hypot(a.x - b.x, a.z - b.z);
        if (long < 0.5) return null;
        const [dx, dz, up] = [(a.x - b.x) / long, (a.z - b.z) / long, (ya - yb) / long];
        return matrix.set(dx, 0, -dz, (a.x + b.x) / 2 - base.x, up, 1, 0, (ya + yb) / 2 + 0.15, dz, 0, dx, (a.z + b.z) / 2 - base.z, 0, 0, 0, 1);
      };
      const put = (kind: keyof typeof shapes, meters: number, half: number, tone: string) => {
        const mesh = this.meshes[kind];
        const spot = counts[kind] < mesh.instanceMatrix.count && placeOn(meters, half);
        if (!spot) return;
        mesh.setMatrixAt(counts[kind], spot);
        mesh.setColorAt(counts[kind]++, colour.set(tone));
      };
      const spot = placeOn(cars[0]!, 6);
      if (spot) stand(`train ${id}`, look, false, spot);
      spots.push(first);
      cars.slice(1).forEach((meters, i) => {
        const [wagon, freight] = wagonShapes[wagons?.[i] ?? 'container'] ?? wagonShapes.closed!;
        put(wagon, meters, wagonLong * 0.33, '#ffffff');
        put(freight, meters, wagonLong * 0.33, loads[i]!);
        spots.push(at(meters));
      });
    }
    for (const [kind, mesh] of Object.entries(this.meshes) as [keyof typeof shapes, InstancedMesh][]) {
      mesh.count = counts[kind];
      mesh.visible = counts[kind] > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.others.end();
    for (const [id, own] of this.models) if (!own.isUsed) { own.model.dispose(); this.models.delete(id); }
    this.shade.count = shades;
    this.shade.visible = shades > 0;
    this.shade.instanceMatrix.needsUpdate = true;
    return spots;
  }

  dispose(): void {
    for (const mesh of [...Object.values(this.meshes), this.shade]) { mesh.geometry.dispose(); mesh.dispose(); }
    (this.shade.material as MeshBasicMaterial).dispose();
    this.others.dispose();
    for (const { model } of this.models.values()) model.dispose();
    this.models.clear();
  }
}
