import { type Color, Group } from 'three';
import { squareSize } from '../land';
import { coloursFor } from '../looks';
import { type Path, type Spot, step } from '../path';
import { MeshBuilder, type Piece, type Thing } from '../pieces';
import { pieceLength, type RoadPiece } from '../road';
import type { Season } from '../../yard/outside';
import { natureOf } from '../../yard/outside';
import type { Sign, Stage } from '../signs';
import type { Landmark } from '../town';
import type { Answer, Order } from '../worker';
import { type Corner, Crowd, follow, Glow, Ground } from './batches';
import { Board } from './board';
import type { Materials } from './materials';
import { createShape } from './shapes';

/** How far one sees, in metres: on a large screen, on a phone and on a slow device. The fog hides everything beyond. */
export const sight = { large: 620, small: 460, slow: 380 };
/** Samples of the road behind the truck that stay. */
const behind = 45;
/** Orders that the worker has at the same time. More would only wait there, and the truck may turn. */
const mostOrders = 4;
/** Things in a square that is closer than this have their better shape. */
const nearby = 80;
/** Batches that are filled in one picture. All of them at once could be seen as a jerk. Two, because near and far trees belong together. */
const fillsPerPicture = 2;

/** Under everything, where the map knows nothing or is not loaded yet. */
const plain = (() => {
  const mesh = new MeshBuilder();
  mesh.quad([-1300, 0, -1300], [-1300, 0, 1300], [1300, 0, 1300], [1300, 0, -1300], 'earth');
  return mesh.build();
})();

/** What the camera sees from above: its place, where it looks, and half of its opening in radians. */
export interface Eye { x: number; z: number; dx: number; dz: number; half: number }

/** The land and the road around the truck. */
export class Scenery {
  readonly group = new Group();
  private worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
  private squares = new Map<string, Piece>();
  private roads = new Map<number, RoadPiece>();
  private orders = new Set<string>();
  private failed = new Map<string, number>();
  private land: Ground;
  private road: Ground;
  private crowds: { things: readonly Thing[]; isNear: boolean | null; crowd: Crowd }[];
  private glow: Glow;
  private boards = new Map<string, Board>();
  private todo: (() => void)[] = [];
  private shown = '';
  private size: number;
  private lamps = 0;

  constructor(private path: Path, stages: Stage[], marks: Landmark[], map: string, private materials: Materials, season: Season | undefined, public reach: number, private lampColour: Color) {
    this.size = squareSize(path.frame);
    this.tell({ do: 'begin', map, path, stages, marks });
    this.worker.onmessage = ({ data }: MessageEvent<Answer>) => this.take(data);

    this.land = new Ground(materials.land, season);
    this.land.mesh.renderOrder = -10;
    this.road = new Ground(materials.road, season);
    const { isBare } = natureOf(season);
    const crowd = (thing: Thing, isNear: boolean | null = null) => {
      const walls = thing === 'shop' ? materials.shops : thing === 'house' || thing === 'block' ? materials.walls : materials.things;
      return { things: [thing], isNear, crowd: new Crowd(createShape(thing, isNear !== false, isBare), walls, coloursFor(thing, season)) };
    };
    const over = (things: Thing[], shape: 'roof' | 'flatRoof', high: (depth: number) => number) =>
      ({ things, isNear: null, crowd: new Crowd(createShape(shape, true, false), materials.things, coloursFor(shape === 'roof' ? 'roof' : 'hall', season), 1, high) });
    this.crowds = [
      crowd('fir', true), crowd('fir', false), crowd('leafy', true), crowd('leafy', false),
      ...(['bush', 'house', 'shop', 'block', 'church', 'column', 'hall', 'chimney', 'silo', 'crane', 'containers', 'winding', 'post', 'lamp'] as const).map((thing) => crowd(thing)),
      over(['house', 'shop'], 'roof', (depth) => depth * 0.46), over(['block'], 'flatRoof', () => 1),
      { things: ['lamp'], isNear: null, crowd: new Crowd(createShape('pool', true, false), materials.pool, ['#ffffff']) },
    ];
    this.glow = new Glow(materials.halo);
    this.group.add(this.land.mesh, this.road.mesh, this.glow.mesh, ...this.crowds.map((c) => c.crowd.mesh));
  }

  private tell(order: Order): void {
    this.worker.postMessage(order);
  }

  private take(answer: Answer): void {
    if (answer.did === 'square') {
      this.orders.delete(answer.key);
      this.squares.set(answer.key, answer.piece);
    } else if (answer.did === 'road') {
      this.orders.delete(`road ${answer.number}`);
      this.roads.set(answer.number, answer.piece);
    } else {
      const { order } = answer;
      const key = order.do === 'square' ? order.key : order.do === 'road' ? `road ${order.number}` : '';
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

  /** What the road is at a sample. */
  aboutRoad(at: number): Pick<RoadPiece, 'kind' | 'ref' | 'country'> | undefined {
    return this.roadAt(at);
  }

  private distanceTo(key: string, { x, z }: Corner): number {
    const [column, row] = key.split(' ').map(Number) as [number, number];
    const [left, top] = [column * this.size, row * this.size];
    return Math.hypot(Math.max(left - x, 0, x - left - this.size), Math.max(top - z, 0, z - top - this.size));
  }

  /** Orders what will be needed next, forgets what is far away, and tells whether everything close to the truck is there. */
  order(at: number, truck: Spot): boolean {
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
    wanted.sort((a, b) => a.far - b.far);
    const now = performance.now();
    for (const { key, order } of wanted) {
      if (this.orders.size >= mostOrders) break;
      if (this.orders.has(key) || now - (this.failed.get(key) ?? -Infinity) < 5000) continue;
      this.orders.add(key);
      this.tell(order);
    }
    for (const key of this.squares.keys()) if (this.distanceTo(key, truck) > this.reach + 150) this.squares.delete(key);
    for (const number of this.roads.keys()) if (number < from - 2 || number > to + 4) this.roads.delete(number);
    return !wanted.some(({ key, far }) => far < 330 && !this.failed.has(key));
  }

  /** Fills the batches with what the camera can see now, some of them in each picture. */
  refresh(origin: Corner, eyes: readonly Eye[], isAll = false): void {
    if (!this.todo.length) this.plan(origin, eyes);
    for (let i = 0; this.todo.length && (isAll || i < fillsPerPicture); i++) this.todo.shift()!();
    for (const batch of [this.land, this.road, this.glow, ...this.crowds.map((c) => c.crowd)]) follow(batch, origin);
  }

  private plan({ x, z }: Corner, eyes: readonly Eye[]): void {
    const isSeen = (key: string, corner: Corner) => {
      const [cx, cz] = [corner.x + this.size / 2, corner.z + this.size / 2];
      return eyes.some((eye) => {
        const [dx, dz] = [cx - eye.x, cz - eye.z];
        const far = Math.hypot(dx, dz);
        if (far < this.size * 0.75) return true;
        const off = Math.acos(Math.max(-1, Math.min(1, (dx * eye.dx + dz * eye.dz) / far)));
        return off < eye.half + 0.15 + Math.asin(Math.min(1, (this.size * 0.71) / far));
      }) && this.distanceTo(key, { x, z }) < this.reach;
    };
    const squares = [...this.squares].filter(([key, piece]) => isSeen(key, piece)).map(([key, piece]) => ({ key, piece, isNear: this.distanceTo(key, { x, z }) < nearby }));
    const roads = [...this.roads];
    const shown = [...squares.map((s) => `${s.key} ${s.isNear}`), ...roads.map(([number]) => number)].join();
    if (shown === this.shown) return;
    this.shown = shown;
    const base = { x, z };
    this.todo = [
      () => this.road.fill(roads.map(([, piece]) => piece), base),
      () => {
        this.land.fill([{ ...base, mesh: plain }, ...squares.map((s) => s.piece)], base);
        this.materials.countFrom(base);
      },
      ...this.crowds.map(({ things, isNear, crowd }) => () => {
        const from = things[0] === 'post' || things[0] === 'lamp' ? roads.map(([, piece]) => piece) : squares.filter((s) => isNear === null || s.isNear === isNear).map((s) => s.piece);
        crowd.fill(from.flatMap((piece) => things.flatMap((thing) => { const list = piece.things[thing]; return list ? { x: piece.x, z: piece.z, list } : []; })), base);
      }),
      () => this.light(roads.map(([, piece]) => piece), base),
      () => this.putBoards(roads.map(([, piece]) => piece)),
    ];
  }

  /** The glow of the street lamps. */
  private light(roads: RoadPiece[], base: Corner): void {
    this.glow.base = base;
    this.glow.clear();
    for (const { x, z, things } of roads) {
      const list = things.lamp ?? [];
      for (let i = 0; i < list.length; i += 8) {
        const turn = list[i + 3]!;
        this.glow.add(list[i]! + x - base.x - Math.sin(turn) * 2, list[i + 1]! + 7.3, list[i + 2]! + z - base.z - Math.cos(turn) * 2, 5, this.lampColour);
      }
    }
    this.glow.finish();
  }

  private putBoards(roads: RoadPiece[]): void {
    const signs = new Map<string, Sign>(roads.flatMap(({ signs }) => signs.map((sign) => [`${sign.kind} ${sign.at}`, sign] as const)));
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
  place(origin: Corner, spotAt: (at: number) => Spot): void {
    for (const { sign, group } of this.boards.values()) {
      const { x, z, dx, dz } = spotAt(sign.at);
      const side = (this.roadAt(sign.at)?.kind === 'motorway' ? 4.6 : 2.4) + 3.4;
      group.position.set(x - dz * side - origin.x, this.heightAt(sign.at) - 0.3, z + dx * side - origin.z);
      group.rotation.y = Math.atan2(-dz, dx);
    }
  }

  setLamps(amount: number): void {
    this.lamps = amount;
    for (const board of this.boards.values()) board.setLamps(amount);
  }

  dispose(): void {
    this.worker.terminate();
    for (const batch of [this.land, this.road, this.glow, ...this.crowds.map((c) => c.crowd), ...this.boards.values()]) batch.dispose();
  }
}
