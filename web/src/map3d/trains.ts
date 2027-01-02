import { BoxGeometry, type BufferGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, type Material, Matrix4, MeshBasicMaterial } from 'three';
import { join } from '../ride/scene/shapes';

// Trains on the main railways of the map, and the barriers that close in front of them. They only give the land life: no trip knows them.
// The models are simple for now.

export interface Track { points: Float32Array; decks: Float32Array | null }
/** A level crossing: its middle, and where the barriers stand, with the direction in which one comes to them. */
export interface GateAt { id: string; x: number; z: number; posts: { x: number; z: number; dx: number; dz: number }[]; /** How long a barrier is. */ long: number }

interface Rail extends Track { along: Float32Array; long: number; cx: number; cz: number; mx: number; mz: number }
interface Part { rail: Rail; way: 1 | -1; start: number }
interface Train { parts: Part[]; head: number; speed: number; cars: number; isFreight: boolean; colour: number }
interface Gate extends GateAt { closed: number; isClosing: boolean }
interface Place { x: number; z: number; deck: number }
type Height = (x: number, z: number) => number | null;

const box = (w: number, h: number, d: number, x: number, y: number, z = 0) => new BoxGeometry(w, h, d).toNonIndexed().translate(x, y + h / 2, z);
const shapes = {
  loco: (): BufferGeometry => join([[box(17, 3, 2.9, 0, 1), '#ffffff'], [box(15, 0.4, 2.2, 0, 4), '#5a6066'], [box(0.1, 1, 2.3, 8.5, 2.6), '#1f272e'], [box(0.1, 1, 2.3, -8.5, 2.6), '#1f272e'], [box(17.1, 0.5, 2.95, 0, 1.2), '#f0d25a'], [box(14, 0.9, 2.2, 0, 0.1), '#22262a']]),
  coach: (): BufferGeometry => join([[box(25, 2.7, 2.85, 0, 1.1), '#ffffff'], [box(23, 0.95, 2.9, 0, 2.35), '#25303a'], [box(24.6, 0.35, 2.4, 0, 3.8), '#a7adb1'], [box(20, 0.9, 2.2, 0, 0.2), '#22262a']]),
  wagon: (): BufferGeometry => join([[box(13.4, 2.4, 2.8, 0, 1.2), '#ffffff'], [box(13, 0.2, 2.4, 0, 3.6), '#4d4a45'], [box(13.6, 0.4, 2.5, 0, 0.8), '#33373a'], [box(11, 0.8, 2.2, 0, 0.05), '#22262a']]),
};
const lengths = { coach: 26.2, wagon: 14.9 };
const paints = ['#2f6fb8', '#c2352b', '#3f7f4f', '#e0a52a', '#d8dbde'];
const freights = ['#8a4a38', '#5d6a5c', '#6f7b88', '#9a7a4c'];
/** So close to each other, two lines are joined. */
const keyOf = (x: number, z: number) => `${Math.round(x / 6)} ${Math.round(z / 6)}`;
const matrix = new Matrix4();
const colour = new Color();

export class Trains {
  readonly group = new Group();
  private tiles = new Map<string, Rail[]>();
  private ends = new Map<string, { rail: Rail; way: 1 | -1 }[]>();
  private gates = new Map<string, Gate>();
  private trains: Train[] = [];
  private near: Rail[] = [];
  private since = 9;
  private clock = 0;
  private meshes: Record<'loco' | 'coach' | 'wagon', InstancedMesh>;
  private booms: InstancedMesh;
  private lamps: InstancedMesh;

  constructor(material: Material, private most: number) {
    const many = (shape: BufferGeometry, skin: Material, count: number) => {
      const mesh = new InstancedMesh(shape, skin, count);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.setColorAt(0, colour);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    this.meshes = { loco: many(shapes.loco(), material, 12), coach: many(shapes.coach(), material, 60), wagon: many(shapes.wagon(), material, 140) };
    this.booms = many(join([0, 1, 2, 3, 4].map((k) => [box(0.2, 0.17, 0.12, 0.1 + k * 0.2, -0.085), k % 2 ? '#f0efea' : '#c2352b'])), material, 160);
    this.lamps = many(new BoxGeometry(0.1, 0.26, 0.26).toNonIndexed(), new MeshBasicMaterial(), 320);
  }

  add(x: number, z: number, key: string, tracks: readonly Track[], gates: readonly GateAt[]): void {
    const rails = tracks.flatMap(({ points, decks }): Rail[] => {
      const along = new Float32Array(points.length / 2);
      for (let i = 1; i < along.length; i++) along[i] = along[i - 1]! + Math.hypot(points[i * 2]! - points[i * 2 - 2]!, points[i * 2 + 1]! - points[i * 2 - 1]!);
      const long = along.at(-1)!;
      const middle = Math.floor(points.length / 4) * 2;
      return long < 4 ? [] : [{ points, decks, along, long, cx: x, cz: z, mx: x + points[middle]!, mz: z + points[middle + 1]! }];
    });
    this.tiles.set(key, rails);
    for (const rail of rails) for (const way of [1, -1] as const) {
      const at = way > 0 ? 0 : rail.points.length - 2;
      const end = keyOf(x + rail.points[at]!, z + rail.points[at + 1]!);
      const list = this.ends.get(end);
      if (list) list.push({ rail, way });
      else this.ends.set(end, [{ rail, way }]);
    }
    for (const gate of gates) this.gates.set(`${key} ${gate.id}`, { ...gate, x: x + gate.x, z: z + gate.z, posts: gate.posts.map((p) => ({ ...p, x: x + p.x, z: z + p.z })), closed: 0, isClosing: false });
    this.since = 9;
  }

  /** Where the own trains of the game are and will be soon: barriers close there, and no other train is near. */
  own: readonly { x: number; z: number }[] = [];

  /** The height of the rails on a bridge or in a tunnel, or null where they lie on the land. */
  deckAt(x: number, z: number): number | null {
    let [best, deck] = [36, null as number | null];
    for (const { points, decks, cx, cz, mx, mz, long } of this.near) {
      if (!decks || Math.hypot(mx - x, mz - z) > long + 60) continue;
      for (let i = 2; i < points.length; i += 2) {
        const [ax, az, bx, bz] = [cx + points[i - 2]!, cz + points[i - 1]!, cx + points[i]!, cz + points[i + 1]!];
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2 || 1)));
        const far = (ax + (bx - ax) * t - x) ** 2 + (az + (bz - az) * t - z) ** 2;
        if (far >= best) continue;
        const [from, to] = [decks[i / 2 - 1]!, decks[i / 2]!];
        [best, deck] = [far, Number.isNaN(from) ? (Number.isNaN(to) ? null : to) : Number.isNaN(to) ? from : from + (to - from) * t];
      }
    }
    return deck;
  }

  isClosed(id: string): boolean {
    return (this.gates.get(id)?.closed ?? 0) > 0.12;
  }

  private onRail({ points, decks, along, cx, cz }: Rail, at: number): Place {
    let [low, high] = [0, along.length - 1];
    while (high - low > 1) { const m = (low + high) >> 1; if (along[m]! <= at) low = m; else high = m; }
    const t = (at - along[low]!) / (along[high]! - along[low]! || 1);
    const mix = (a: number, b: number) => a + (b - a) * t;
    const [from, to] = decks ? [decks[low]!, decks[high]!] : [NaN, NaN];
    return { x: cx + mix(points[low * 2]!, points[high * 2]!), z: cz + mix(points[low * 2 + 1]!, points[high * 2 + 1]!), deck: Number.isNaN(from) ? to : Number.isNaN(to) ? from : mix(from, to) };
  }

  private placeOf({ parts }: Train, s: number): Place | null {
    const part = parts.findLast((p) => p.start <= s);
    if (!part || s > part.start + part.rail.long) return null;
    return this.onRail(part.rail, part.way > 0 ? s - part.start : part.rail.long - (s - part.start));
  }

  /** Goes on where the line ends: straight on, if there is a choice. */
  private goOn(train: Train): boolean {
    const last = train.parts.at(-1)!;
    const { rail, way, start } = last;
    const [a, b] = [this.onRail(rail, way > 0 ? Math.max(0, rail.long - 12) : Math.min(rail.long, 12)), this.onRail(rail, way > 0 ? rail.long : 0)];
    const long = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    let [best, next] = [0.75, null as { rail: Rail; way: 1 | -1 } | null];
    for (const other of this.ends.get(keyOf(b.x, b.z)) ?? []) {
      if (other.rail === rail) continue;
      const c = this.onRail(other.rail, other.way > 0 ? Math.min(12, other.rail.long) : Math.max(0, other.rail.long - 12));
      const far = Math.hypot(c.x - b.x, c.z - b.z) || 1;
      const straight = ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z)) / (long * far);
      if (straight > best) [best, next] = [straight, other];
    }
    if (!next) return false;
    train.parts.push({ ...next, start: start + rail.long });
    return true;
  }

  /** `busy` are the real vehicles of the game: no barrier closes in front of them, so the train waits instead. */
  step(seconds: number, quick: number, middle: { x: number; z: number }, reach: number, heightAt: Height, base: { x: number; z: number }, busy: readonly { x: number; z: number }[]): void {
    this.clock += seconds;
    this.since += seconds;
    if (this.since > 0.8) {
      this.since = 0;
      this.near = [...this.tiles.values()].flatMap((rails) => rails.filter((r) => Math.hypot(r.mx - middle.x, r.mz - middle.z) < reach + r.long / 2));
    }
    const gates = [...this.gates.values()].filter((g) => Math.hypot(g.x - middle.x, g.z - middle.z) < reach);
    if (this.trains.length < this.most && this.near.length && Math.random() < seconds * 1.6) {
      const far = this.near.filter((r) => r.long > 150);
      const rail = far[Math.floor(Math.random() * far.length)];
      const isFreight = Math.random() < 0.5;
      if (rail) this.trains.push({ parts: [{ rail, way: Math.random() < 0.5 ? 1 : -1, start: 0 }], head: Math.random() * rail.long, speed: isFreight ? 20 : 32, cars: isFreight ? 9 + Math.floor(Math.random() * 14) : 3 + Math.floor(Math.random() * 5), isFreight, colour: Math.floor(Math.random() * 97) });
    }
    const counts = { loco: 0, coach: 0, wagon: 0 };
    for (const gate of gates) gate.isClosing = this.own.some((s) => Math.hypot(s.x - gate.x, s.z - gate.z) < 30);
    this.trains = this.trains.filter((train) => {
      const each = train.isFreight ? lengths.wagon : lengths.coach;
      const front = this.placeOf(train, train.head);
      const ahead = this.placeOf(train, train.head + 14) ?? front;
      let isWaiting = false;
      const warn = train.speed * quick * 6.5 + 70;
      if (front && ahead) for (const gate of gates) {
        const [gx, gz] = [gate.x - front.x, gate.z - front.z];
        const far = Math.hypot(gx, gz);
        const isAhead = gx * (ahead.x - front.x) + gz * (ahead.z - front.z) > 0;
        if (isAhead && far < warn) {
          if (gate.closed < 0.2 && busy.some((v) => Math.hypot(v.x - gate.x, v.z - gate.z) < 150)) { if (far < 160) isWaiting = true; } else gate.isClosing = true;
          // It never drives through an open barrier.
          if (far < 45 && gate.closed < 0.9) isWaiting = true;
        }
      }
      if (!isWaiting) train.head += train.speed * quick * seconds;
      const last = () => { const p = train.parts.at(-1)!; return p.start + p.rail.long; };
      for (let k = 0; k < 6 && train.head + 60 > last(); k++) if (!this.goOn(train)) break;
      const long = each * train.cars + 22;
      while (train.parts.length > 1 && train.parts[1]!.start < train.head - long - 60) train.parts.shift();
      const place = (kind: 'loco' | 'coach' | 'wagon', s: number, half: number, paint: string) => {
        const [a, b] = [this.placeOf(train, s + half), this.placeOf(train, s - half)];
        if (!a || !b || counts[kind] >= this.meshes[kind].instanceMatrix.count) return;
        const [ya, yb] = [a, b].map((p) => (Number.isNaN(p.deck) ? heightAt(p.x, p.z) : p.deck)) as [number | null, number | null];
        if (ya === null || yb === null) return;
        const flat = Math.hypot(a.x - b.x, a.z - b.z) || 1;
        const [dx, dz, up] = [(a.x - b.x) / flat, (a.z - b.z) / flat, (ya - yb) / flat];
        matrix.set(dx, 0, -dz, (a.x + b.x) / 2 - base.x, up, 1, 0, (ya + yb) / 2 + 0.15, dz, 0, dx, (a.z + b.z) / 2 - base.z, 0, 0, 0, 1);
        this.meshes[kind].setMatrixAt(counts[kind], matrix);
        this.meshes[kind].setColorAt(counts[kind]++, colour.set(paint));
        for (const gate of gates) if (Math.hypot(gate.x - (a.x + b.x) / 2, gate.z - (a.z + b.z) / 2) < half + 22) gate.isClosing = true;
      };
      const paint = paints[train.colour % paints.length]!;
      place('loco', train.head - 9, 6, train.isFreight ? paints[(train.colour * 3) % paints.length]! : paint);
      for (let i = 0; i < train.cars; i++) place(train.isFreight ? 'wagon' : 'coach', train.head - 19.5 - each * (i + 0.5), each * 0.36, train.isFreight ? freights[(train.colour + (i % 7 === 3 ? 1 : 0)) % freights.length]! : paint);
      return train.head - long < last() && front !== null && !this.own.some((s) => Math.hypot(s.x - front.x, s.z - front.z) < 350) && Math.hypot(front.x - middle.x, front.z - middle.z) < reach * 1.7;
    });
    for (const kind of ['loco', 'coach', 'wagon'] as const) this.send(this.meshes[kind], counts[kind]);

    let [booms, lights] = [0, 0];
    const blink = this.clock % 1 < 0.5;
    for (const gate of gates) {
      gate.closed = Math.max(0, Math.min(1, gate.closed + (gate.isClosing ? 1 : -1) * seconds * 0.55 * Math.max(1, quick / 2)));
      for (const { x, z, dx, dz } of gate.posts) {
        const y = heightAt(x, z);
        if (y === null || booms >= 158) continue;
        const [sx, sz] = [-dz, dx];
        // From almost upright to lying across the road
        const lean = 1.32 - 1.29 * gate.closed;
        const [cos, sin] = [Math.cos(lean) * gate.long, Math.sin(lean) * gate.long];
        const [px, pz] = [x + dx * 0.7 - base.x, z + dz * 0.7 - base.z];
        // X goes along the barrier, to the other side of the road
        matrix.set(-sx * cos, sx * Math.sin(lean), dx, px, sin, Math.cos(lean), 0, y + 1.1, -sz * cos, sz * Math.sin(lean), dz, pz, 0, 0, 0, 1);
        this.booms.setMatrixAt(booms, matrix);
        this.booms.setColorAt(booms++, colour.set('#ffffff'));
        for (const k of [1, -1]) {
          matrix.set(dx, 0, sx, x - dx * 0.2 + sx * 0.28 * k - base.x, 0, 1, 0, y + 2.2, dz, 0, sz, z - dz * 0.2 + sz * 0.28 * k - base.z, 0, 0, 0, 1);
          this.lamps.setMatrixAt(lights, matrix);
          this.lamps.setColorAt(lights++, colour.set(gate.closed > 0.03 && blink === k > 0 ? '#ff3b28' : '#3a1512'));
        }
      }
    }
    this.send(this.booms, booms);
    this.send(this.lamps, lights);
  }

  private send(mesh: InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}
