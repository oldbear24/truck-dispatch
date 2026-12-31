import { type Color, Group, Mesh } from 'three';
import { type Eye, Seen, stride } from '../camera';
import { squareSize } from '../land';
import { coloursFor } from '../looks';
import { farStep } from '../maker';
import { mountainsFrom, treeLineOn } from '../mountains';
import { type Path, type Spot, spotAt, step } from '../path';
import type { Piece, Thing } from '../pieces';
import type { Ground as RoadGround } from '../course';
import { isWide, pieceLength, rightOf, type RoadPiece } from '../road';
import type { Ring } from '../round';
import type { Season } from '../../yard/outside';
import { natureOf } from '../../yard/outside';
import type { Sign, Stage } from '../signs';
import type { Space } from '../space';
import type { Landmark } from '../town';
import type { Answer, Order } from '../worker';
import { type Corner, Crowd, follow, Glow, Ground, type Origin } from './batches';
import { Board } from './board';
import { farBegins, type Materials } from './materials';
import { hasTrain } from '../finds';
import { createFind } from './findShapes';
import { createShape } from './shapes';

/** How far one sees, in metres: on a large screen, on a phone and on a slow device. The fog hides everything beyond. */
export const sight = { large: 540, small: 420, slow: 340 };
/** Samples of the road behind the truck that stay. */
const behind = 45;
/** Orders that the worker has at the same time. More would only wait there, and the truck may turn. */
const mostOrders = 6;
/** Trees that are closer than this have their better shape. */
const nearby = 85;
/** Up to here, one sees small things on the ground. */
const detailed = 150;
/** Batches that are filled in one picture. All of them at once could be seen as a jerk. Two, because near and far trees belong together. */
const fillsPerPicture = 2;

/** Makes the land. It needs a moment to begin, so it starts before anything else. */
export const startWorker = () => new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });

/** The land and the road around the truck. */
export class Scenery {
  readonly group = new Group();
  private squares = new Map<string, Piece>();
  private roads = new Map<number, RoadPiece>();
  private orders = new Set<string>();
  private failed = new Map<string, number>();
  /** The bare land, which is drawn once for the depth and once for its colour, and what is painted on it. */
  private base: Ground;
  private bare: Mesh;
  private land: Ground;
  private far: Ground;
  private farKey = '';
  private road: Ground;
  private crowds: { things: readonly Thing[]; isNear: boolean | null; crowd: Crowd }[];
  private glow: Glow;
  private boards = new Map<string, Board>();
  private todo: (() => void)[] = [];
  private shown = '';
  /** Up to here, in metres, the land is complete. Behind it, one sees the hills in the distance. */
  known = 0;
  /** The day of the game, which decides what is there. */
  day = 0;
  /** Height of the lowest land in sight, where fog lies. */
  floor = 0;
  private waiting: (() => void)[] = [];
  private rings: Ring[] = [];
  /** There is more to order as soon as something has come. */
  isHungry = true;
  private size: number;
  private lamps = 0;

  constructor(private worker: Worker, private path: Path, stages: Stage[], marks: Landmark[], map: string, heights: string, private materials: Materials, season: Season | undefined, public reach: number, private lampColour: Color) {
    this.size = squareSize(path.frame);
    this.tell({ do: 'begin', map, heights, path, stages, marks });
    this.worker.onmessage = ({ data }: MessageEvent<Answer>) => this.take(data);

    // Hills in the distance come first. Everything around the truck lies in front of them, so their depth is forgotten again.
    this.far = new Ground(materials.far, season);
    this.far.mesh.renderOrder = -15;
    this.far.mesh.onAfterRender = (renderer) => renderer.clearDepth();
    this.base = new Ground(materials.depth, season);
    this.base.mesh.renderOrder = -12;
    this.bare = new Mesh(this.base.mesh.geometry, materials.land);
    this.bare.renderOrder = -11;
    this.land = new Ground(materials.land, season);
    this.land.mesh.renderOrder = -10;
    for (const mesh of [this.bare, this.far.mesh]) mesh.frustumCulled = false;
    this.bare.receiveShadow = true;
    this.road = new Ground(materials.road, season);
    const { isBare } = natureOf(season);
    const crowd = (thing: Exclude<Thing, 'spot' | 'wagon'>, isNear: boolean | null = null) => {
      const walls = thing === 'shop' ? materials.shops : thing === 'house' || thing === 'block' ? materials.walls : materials.things;
      return { things: [thing], isNear, crowd: new Crowd(createShape(thing, isNear !== false, isBare), walls, coloursFor(thing, season)) };
    };
    const over = (things: Thing[], shape: 'roof' | 'flatRoof', high: (depth: number) => number) =>
      ({ things, isNear: null, crowd: new Crowd(createShape(shape, true, false), materials.things, coloursFor(shape === 'roof' ? 'roof' : 'hall', season), 1, high) });
    this.crowds = [
      crowd('fir', true), crowd('fir', false), crowd('leafy', true), crowd('leafy', false),
      ...(['bush', 'house', 'shop', 'block', 'church', 'column', 'hall', 'chimney', 'silo', 'crane', 'containers', 'winding', 'post', 'lamp', 'hut', 'fence', 'haystack', 'rock'] as const).map((thing) => crowd(thing)),
      // In winter, the cows are in their stables.
      ...(season === 'winter' ? [] : (['cow', 'flowers'] as const).map((thing) => crowd(thing))),
      { things: ['wagon'], isNear: null, crowd: new Crowd(createFind('wagon'), materials.things, coloursFor('wagon')) },
      over(['house', 'shop'], 'roof', (depth) => depth * 0.46), over(['block'], 'flatRoof', () => 1),
      { things: ['lamp'], isNear: null, crowd: new Crowd(createShape('pool', true, false), materials.pool, ['#ffffff']) },
    ];
    this.glow = new Glow(materials.halo, reach > sight.small ? 420 : 200);
    this.group.add(this.far.mesh, this.base.mesh, this.bare, this.land.mesh, this.road.mesh, this.glow.mesh, ...this.crowds.map((c) => c.crowd.mesh));
  }

  private tell(order: Order): void {
    this.worker.postMessage(order);
  }

  /** The roundabout at a sample, where the own road is only a part of a ring. */
  ringAt(at: number): Ring | undefined {
    return this.rings.find((r) => at > r.open && at < r.close);
  }

  /** Until something new has come. A page in the background may look at its clock only once a second, but messages always come at once. */
  news(): Promise<void> {
    return new Promise((done) => { this.waiting.push(done); setTimeout(done, 1000); });
  }

  private take(answer: Answer): void {
    for (const done of this.waiting.splice(0)) done();
    if (answer.did === 'way') {
      this.path.x.set(answer.x, answer.from);
      this.path.z.set(answer.z, answer.from);
      if (answer.ring) this.rings.push(answer.ring);
    } else if (answer.did === 'square') {
      this.orders.delete(answer.key);
      this.squares.set(answer.key, answer.piece);
    } else if (answer.did === 'far') {
      this.orders.delete('far');
      this.farKey = answer.key;
      this.far.fill([answer.piece], answer.piece);
      const { x, z, mesh: { position } } = answer.piece;
      let [low, high] = [Infinity, -Infinity];
      for (let i = 1; i < position.length; i += 3) [low, high] = [Math.min(low, position[i]!), Math.max(high, position[i]!)];
      this.materials.climb(mountainsFrom(low, high), treeLineOn(this.path.frame, x, z));
      this.floor = low;
    } else if (answer.did === 'road') {
      this.orders.delete(`road ${answer.number}`);
      this.roads.set(answer.number, answer.piece);
    } else {
      const { order } = answer;
      const key = order.do === 'square' ? order.key : order.do === 'road' ? `road ${order.number}` : 'far';
      this.orders.delete(key);
      this.failed.set(key, performance.now());
    }
  }

  private roadAt(at: number): RoadPiece | undefined {
    return this.roads.get(Math.floor(Math.max(0, at) / pieceLength));
  }

  /** Height of the road above the land. Before a piece is there, it is flat. */
  heightAt = (at: number): number => {
    const heights = this.roadAt(at)?.heights;
    if (!heights) return 0;
    const k = Math.max(0, at) % pieceLength;
    const i = Math.min(Math.floor(k), heights.length - 2);
    return heights[i]! + (heights[i + 1]! - heights[i]!) * Math.min(1, k - i);
  };

  /** How much higher the camera has to be, so that no hill hides the truck. */
  liftAt(at: number, view: 'beside' | 'behind'): number {
    const lift = this.roadAt(at)?.lift[view];
    if (!lift) return 0;
    const k = Math.max(0, at) % pieceLength;
    const i = Math.min(Math.floor(k), lift.length - 2);
    return lift[i]! + (lift[i + 1]! - lift[i]!) * Math.min(1, k - i);
  }

  /** Height of the land at a place, or nothing where it is not loaded. */
  landAt(x: number, z: number): number | null {
    const piece = this.squares.get(`${Math.floor(x / this.size)} ${Math.floor(z / this.size)}`);
    if (!piece) return null;
    const [px, pz] = [x - piece.x, z - piece.z];
    const { position, index } = piece.base;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3];
      const [ax, az, bx, bz, cx, cz] = [position[a]!, position[a + 2]!, position[b]!, position[b + 2]!, position[c]!, position[c + 2]!];
      const all = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      const u = ((px - ax) * (cz - az) - (pz - az) * (cx - ax)) / all;
      const v = ((bx - ax) * (pz - az) - (bz - az) * (px - ax)) / all;
      if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0001) return position[a + 1]! + (position[b + 1]! - position[a + 1]!) * u + (position[c + 1]! - position[a + 1]!) * v;
    }
    return null;
  }

  /** From 0 outside to 1 in a tunnel, softly over some samples. */
  tunnelAt(at: number, soft: number): number {
    let sum = 0;
    for (let k = -4; k <= 4; k++) {
      const there = Math.max(0, Math.round(at + (k / 4) * soft));
      sum += this.roadAt(there)?.tunnel[there % pieceLength] ?? 0;
    }
    return sum / 9;
  }

  /** Whether there is room beside the road, and what road it is. Null while it is not loaded. */
  groundAt(at: number): RoadGround | null {
    const piece = this.roadAt(at);
    if (!piece) return null;
    const k = Math.max(0, Math.round(at)) % pieceLength;
    return { road: { right: rightOf(piece.kind), isWide: isWide(piece.kind) }, isFree: piece.room[k] === 1, isTunnel: piece.tunnel[k] === 1 };
  }

  /** Clears the land where a stop needs it. */
  clear(space: Space | null): void {
    this.space = space;
    this.shown = '';
  }
  private space: Space | null = null;

  /** Whether the place of a sign is paved. */
  private isPaved(at: number): boolean {
    const { x, z, dx, dz } = spotAt(this.path, at);
    return this.space?.has(x - dz * 7, z + dx * 7) ?? false;
  }

  /** Free spots for the album around a place. `ground` is a number of finds.ts, and half of one more high up in the mountains. */
  spots({ x, z }: Corner, reach: number): { x: number; y: number; z: number; turn: number; room: number; ground: number; away: number; luck: number; far: number }[] {
    return this.thingsNear({ x, z }, reach, ['spot']).map(({ width: room, height: ground, depth: away, shade: luck, ...at }) => ({ ...at, room, ground, away, luck, far: Math.hypot(at.x - x, at.z - z) }));
  }

  /** Some kinds of things around a place, with their places in the land. */
  thingsNear({ x, z }: Corner, reach: number, kinds: readonly Thing[]): { thing: Thing; x: number; y: number; z: number; turn: number; width: number; height: number; depth: number; shade: number }[] {
    return [...this.squares].flatMap(([key, piece]) => (this.distanceTo(key, { x, z }) > reach ? [] : kinds.flatMap((thing) => {
      const list = piece.things[thing] ?? new Float32Array(0);
      return Array.from({ length: list.length / 8 }, (_, i) => {
        const [a, y, b, turn, width, height, depth, shade] = list.subarray(i * 8, i * 8 + 8) as unknown as [number, number, number, number, number, number, number, number];
        return { thing, x: a + piece.x, y, z: b + piece.z, turn, width, height, depth, shade };
      }).filter((t) => Math.hypot(t.x - x, t.z - z) < reach);
    })));
  }

  /** Signs that are not on the map, but in this world. */
  private extra: readonly Sign[] = [];
  stand(signs: readonly Sign[]): void {
    this.extra = signs;
  }

  /** The posts beside the road in front of the truck, which throw its light back. */
  postsAhead(at: number, far: number): [x: number, y: number, z: number][] {
    const found: [number, number, number][] = [];
    for (let piece = Math.floor(at / pieceLength); piece <= Math.floor((at + far / step) / pieceLength); piece++) {
      const road = this.roads.get(piece);
      const list = road?.things.post;
      if (road && list) for (let i = 0; i < list.length; i += 8) found.push([list[i]! + road.x, list[i + 1]!, list[i + 2]! + road.z]);
    }
    return found;
  }

  /** What the road is at a sample. */
  aboutRoad(at: number): Pick<RoadPiece, 'kind' | 'ref' | 'country'> | undefined {
    return this.roadAt(at);
  }

  /** The corners of the squares, which are asked for in every picture. */
  private corners = new Map<string, Corner>();
  private distanceTo(key: string, { x, z }: Corner): number {
    let corner = this.corners.get(key);
    if (!corner) {
      const [column, row] = key.split(' ').map(Number) as [number, number];
      this.corners.set(key, (corner = { x: column * this.size, z: row * this.size }));
    }
    const { x: left, z: top } = corner;
    return Math.hypot(Math.max(left - x, 0, x - left - this.size), Math.max(top - z, 0, z - top - this.size));
  }

  /** Orders what will be needed next, forgets what is far away, and tells whether everything close to the truck is there. */
  order(at: number, truck: Spot, needs = 330, road = needs): boolean {
    const wanted: { key: string; far: number; order: Order }[] = [];
    const [from, to] = [Math.floor((at - behind) / pieceLength), Math.floor((at + this.reach / step) / pieceLength)];
    for (let number = Math.max(0, from); number <= Math.min(to, Math.ceil((this.path.count - 1) / pieceLength) - 1); number++) {
      if (!this.roads.has(number)) wanted.push({ key: `road ${number}`, far: Math.abs(number * pieceLength - at) * step * 0.5, order: { do: 'road', number } });
    }
    const steps = Math.ceil(this.reach / this.size);
    const [column, row] = [Math.floor(truck.x / this.size), Math.floor(truck.z / this.size)];
    for (let a = -steps; a <= steps; a++) {
      for (let b = -steps; b <= steps; b++) {
        const key = `${column + a} ${row + b}`;
        const far = this.distanceTo(key, truck);
        if (far > this.reach || this.squares.has(key)) continue;
        // The way leads to what lies ahead, so that comes first.
        const ahead = (a * truck.dx + b * truck.dz) * this.size;
        wanted.push({ key, far: far - Math.max(-100, Math.min(ahead, 200)) * 0.4, order: { do: 'square', key } });
      }
    }
    const far = `${Math.round(truck.x / farStep / 4) * 4} ${Math.round(truck.z / farStep / 4) * 4}`;
    if (far !== this.farKey) wanted.push({ key: 'far', far: 30, order: { do: 'far', key: far } });
    wanted.sort((a, b) => a.far - b.far);
    // The hills in the distance begin before the first square that is missing.
    let missing = Infinity;
    for (const { key } of wanted) if (key !== 'far' && !key.startsWith('road')) missing = Math.min(missing, this.distanceTo(key, truck));
    this.known = missing / farBegins;
    this.isHungry = wanted.length > this.orders.size;
    const now = performance.now();
    for (const { key, order } of wanted) {
      if (this.orders.size >= mostOrders) break;
      if (this.orders.has(key) || now - (this.failed.get(key) ?? -Infinity) < 5000) continue;
      this.orders.add(key);
      this.tell(order);
    }
    for (const key of this.squares.keys()) if (this.distanceTo(key, truck) > this.reach + 150) this.squares.delete(key);
    for (const number of this.roads.keys()) if (number < from - 2 || number > to + 4) this.roads.delete(number);
    return !wanted.some(({ key, far }) => far < (key.startsWith('road') ? road : needs) && !this.failed.has(key));
  }

  /** Fills the batches with what the camera can see now, some of them in each picture. */
  refresh(origin: Origin, eyes: readonly Eye[], isAll = false): void {
    if (!this.todo.length) this.plan(origin, eyes);
    for (let i = 0; this.todo.length && (isAll || i < fillsPerPicture); i++) this.todo.shift()!();
    for (const batch of [this.far, this.base, this.land, this.road, this.glow, ...this.crowds.map((c) => c.crowd)]) follow(batch, origin);
    this.bare.position.copy(this.base.mesh.position);
  }

  private plan({ x, z }: Corner, eyes: readonly Eye[]): void {
    const seen = new Seen(eyes);
    const squares = [...this.squares].flatMap(([key, piece]) => {
      const far = this.distanceTo(key, { x, z });
      const [left, top, right, bottom] = [piece.x, piece.z, piece.x + this.size, piece.z + this.size];
      return far < this.reach && seen.has([left, top, right, top, right, bottom, left, bottom]) ? [{ key, piece, isClose: far < detailed }] : [];
    });
    const roads = [...this.roads];
    // Everything is looked through again after some metres, when something new is there, and when the camera swings.
    const shown = [Math.floor(x / stride), Math.floor(z / stride), eyes.length, eyes[0]!.dx.toFixed(1), eyes[0]!.dz.toFixed(1), ...squares.map((s) => `${s.key} ${s.isClose}`), ...roads.map(([number]) => number)].join();
    if (shown === this.shown) return;
    this.shown = shown;
    const base = { x, z };
    this.todo = [
      () => this.road.fill(roads.map(([, piece]) => piece), base, seen),
      () => {
        this.base.fill(squares.map(({ piece: { x, z, base: mesh } }) => ({ x, z, mesh })), base, seen);
        this.bare.geometry = this.base.mesh.geometry;
        this.land.fill(squares.flatMap(({ piece: { x, z, mesh, detail, roads, lines }, isClose }) => (isClose ? [mesh, detail, roads, lines] : [mesh, roads]).map((mesh) => ({ x, z, mesh }))), base, seen);
        this.materials.countFrom(base);
      },
      ...this.crowds.map(({ things, isNear, crowd }) => () => {
        const from = things[0] === 'post' ? roads.map(([, piece]) => piece) : things[0] === 'lamp' ? [...roads.map(([, piece]) => piece), ...squares.map((s) => s.piece)] : squares.map((s) => s.piece);
        // Whatever is further away than the reach lies below the land, see materials.ts. Only a chimney is higher than that.
        const reach = this.reach + (things[0] === 'chimney' ? 100 : stride);
        // Small things are only there close to the truck.
        const most = things[0] === 'flowers' ? 95 : things[0] === 'fence' || things[0] === 'cow' || things[0] === 'haystack' ? 210 : reach;
        const isThere = (px: number, pz: number, turn: number, wide: number, deep: number) => Math.hypot(px - x, pz - z) < most && seen.hasThing(px, pz) && !this.space?.isTouchedBy(things[0]!, px, pz, turn, wide, deep) && (isNear === null || isNear === Math.hypot(px - x, pz - z) < nearby);
        if (things[0] === 'wagon') return crowd.fill(from.map(({ x, z, things: { wagon = new Float32Array(0) } }) => ({ x, z, list: wagon.filter((_, i) => hasTrain(wagon[Math.floor(i / 8) * 8 + 7]!, this.day)) })), base, isThere);
        crowd.fill(from.flatMap((piece) => things.flatMap((thing) => { const list = piece.things[thing]; return list ? { x: piece.x, z: piece.z, list } : []; })), base, isThere);
      }),
      () => this.light([...roads.map(([, piece]) => piece), ...squares.map((s) => s.piece)], base),
      () => this.putBoards(roads.map(([, piece]) => piece)),
    ];
  }

  /** The glow of the street lamps. */
  private light(pieces: readonly Pick<Piece, 'x' | 'z' | 'things'>[], base: Corner): void {
    this.glow.base = base;
    this.glow.clear();
    for (const { x, z, things } of pieces) {
      const list = things.lamp ?? [];
      for (let i = 0; i < list.length; i += 8) {
        const turn = list[i + 3]!;
        if (this.space?.isTouchedBy('lamp', list[i]! + x, list[i + 2]! + z, turn, 1, 1)) continue;
        this.glow.add(list[i]! + x - base.x - Math.sin(turn) * 2, list[i + 1]! + 7.3, list[i + 2]! + z - base.z - Math.cos(turn) * 2, 5, this.lampColour);
      }
    }
    this.glow.finish();
  }

  private putBoards(roads: RoadPiece[]): void {
    const own = this.extra.filter(({ at }) => roads.includes(this.roadAt(at)!));
    const signs = new Map<string, Sign>([...roads, { signs: own }].flatMap(({ signs }) => signs.filter((sign) => !this.isPaved(sign.at)).map((sign) => [`${sign.kind} ${sign.at}`, sign] as const)));
    for (const [key, board] of this.boards) {
      if (signs.has(key)) continue;
      board.dispose();
      this.boards.delete(key);
    }
    for (const [key, sign] of signs) {
      if (this.boards.has(key)) continue;
      const board = new Board(sign);
      board.setLamps(this.lamps);
      this.boards.set(key, board);
      this.group.add(board.group);
    }
  }

  /** The signs do not lie in a batch, so they get their places in each picture. */
  place(origin: Origin, spotAt: (at: number) => Spot): void {
    for (const { sign, group, width } of this.boards.values()) {
      const { x, z, dx, dz } = spotAt(sign.at);
      const side = (this.roadAt(sign.at)?.kind === 'motorway' ? 4.6 : 2.4) + 3.4 + (sign.kind === 'welcome' ? width / 2 - 1.6 : 0);
      group.position.set(x - dz * side - origin.x, this.heightAt(sign.at) - 0.3 - origin.y, z + dx * side - origin.z);
      group.rotation.y = Math.atan2(-dz, dx);
    }
  }

  setLamps(amount: number): void {
    this.lamps = amount;
    for (const board of this.boards.values()) board.setLamps(amount);
  }

  dispose(): void {
    this.worker.terminate();
    for (const batch of [this.far, this.base, this.land, this.road, this.glow, ...this.crowds.map((c) => c.crowd), ...this.boards.values()]) batch.dispose();
  }
}
