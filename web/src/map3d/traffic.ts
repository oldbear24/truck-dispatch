import { InstancedMesh, Mesh, Matrix4, type Material, Color, DynamicDrawUsage, type BufferGeometry } from 'three';
import { chance } from '../ride/path';
import { createShape, join } from '../ride/scene/shapes';
import { BoxGeometry, MeshBasicMaterial, PlaneGeometry } from 'three';
import type { Lane } from './worker';
import { widthOf } from './widths';

// Cars and trucks that drive on the real roads of the map. They are only there to give it life: the sample knows no real trips.

interface Road { gates: { id: string; from: number; to: number }[]; points: Float32Array; decks: Float32Array | null; along: Float32Array; long: number; isOneWay: boolean; /** Others drive there, too. Small streets are only for the vehicles of the game. */ isBusy: boolean; side: number; kmh: number; x: number; z: number; cx: number; cz: number }
/** A place on a road, in the lane of somebody who drives in a direction, which is that of the road there. */
export interface OnRoad { x: number; z: number; deck: number; road: object; dx: number; dz: number }
interface Vehicle { road: Road; at: number; way: 1 | -1; speed: number; isTruck: boolean }

const box = (w: number, h: number, d: number, x: number, y: number) => new BoxGeometry(w, h, d).toNonIndexed().translate(x, y + h / 2, 0);
/** A truck with its trailer, 16 metres long, with its front towards X. */
export const truckShape = (cab: string, cover: string): BufferGeometry => join([
  [box(2.3, 2.9, 2.5, 6.6, 0.7), cab], [box(0.1, 1.1, 2.2, 7.77, 2), '#27323c'], [box(13.2, 2.8, 2.55, -1.4, 1.15), cover], [box(13, 0.35, 2.2, -1.2, 0.75), '#3a4046'],
  [box(1.1, 1, 2.4, 6.7, 0), '#1d2125'], [box(3.4, 1, 2.4, -5, 0), '#1d2125'], [box(1.1, 1, 2.4, 3.4, 0), '#1d2125'],
]);

const shadowSkin = new MeshBasicMaterial({ color: '#1c2416', transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
const spotUnder = (long: number, wide: number) => new PlaneGeometry(long, wide).rotateX(-Math.PI / 2).translate(0.3, 0.04, 0.35);

const cellOf = (x: number, z: number, a = 0, b = 0) => (Math.floor(x / 40) + a) * 1_000_003 + Math.floor(z / 40) + b;

const matrix = new Matrix4();

export class Traffic {
  private tiles = new Map<string, { x: number; z: number; roads: Road[] }>();
  private ends = new Map<string, { road: Road; way: 1 | -1 }[]>();
  private vehicles: Vehicle[] = [];
  readonly cars: InstancedMesh;
  readonly trucks: InstancedMesh;
  /** The dark spots under cars and under trucks. */
  readonly under: [InstancedMesh, InstancedMesh];
  /** One truck is the own one. */
  readonly own: Mesh;
  ownPlace: { x: number; z: number; dx: number; dz: number } | null = null;
  private mine: Vehicle | null = null;
  /** How many times quicker than in real life everything drives. In the game, it is four times. */
  quick = 1;
  private near: Road[] = [];
  private corners = new Map<Road, { x: number; z: number }>();
  private since = 0;
  private cells = new Map<number, [road: Road, part: number][]>();
  private count = 0;

  constructor(material: Material, private most: number) {
    this.cars = new InstancedMesh(createShape('car', true, false), material, most);
    this.under = [new InstancedMesh(spotUnder(5, 2.5), shadowSkin, most), new InstancedMesh(spotUnder(17, 3.4), shadowSkin, most + 1)];
    this.trucks = new InstancedMesh(truckShape('#ffffff', '#e4e7e8'), material, most);
    this.own = new Mesh(truckShape('#e8792b', '#f3efe4'), material);
    this.own.matrixAutoUpdate = false;
    this.own.frustumCulled = false;
    this.own.visible = false;
    const colours = ['#b23a2c', '#386ba3', '#cfd4d8', '#4a545e', '#c0922f', '#8c979f', '#dfe2e4', '#3b6b54', '#f0f1f1'];
    for (const mesh of this.under) { mesh.frustumCulled = false; mesh.count = 0; mesh.instanceMatrix.setUsage(DynamicDrawUsage); }
    for (const mesh of [this.cars, this.trucks]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      for (let i = 0; i < most; i++) mesh.setColorAt(i, new Color(colours[Math.floor(chance(i, mesh === this.cars ? 1 : 2) * colours.length)]!));
      mesh.count = 0;
    }
  }

  /** The roads of a tile, whose corner is at a place in the large frame. */
  add(key: string, x: number, z: number, lanes: Lane[]): void {
    const roads = lanes.flatMap(({ kind, points, decks, isOneWay, gates }): Road[] => {
      const along = new Float32Array(points.length / 2);
      for (let i = 1; i < along.length; i++) along[i] = along[i - 1]! + Math.hypot(points[i * 2]! - points[i * 2 - 2]!, points[i * 2 + 1]! - points[i * 2 - 1]!);
      const long = along.at(-1)!;
      if (long < 2) return [];
      const middle = Math.floor(points.length / 4) * 2;
      return [{ gates: gates.map((g) => ({ ...g, id: `${key} ${g.id}` })), points, decks, along, long, isOneWay, isBusy: kind !== 'street' && kind !== 'ramp', cx: x, cz: z, side: widthOf[kind] * (isOneWay ? (kind === 'ramp' ? 0 : 0.22) : 0.25), kmh: kind === 'motorway' ? 115 : kind === 'trunk' ? 80 : 52, x: x + points[middle]!, z: z + points[middle + 1]! }];
    });
    this.tiles.set(key, { x, z, roads });
    // Which parts of roads are near a place
    for (const road of roads) for (let i = 1; i < road.along.length; i++) {
      const [ax, az, bx, bz] = [x + road.points[i * 2 - 2]!, z + road.points[i * 2 - 1]!, x + road.points[i * 2]!, z + road.points[i * 2 + 1]!];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 20));
      let last = NaN;
      for (let k = 0; k <= steps; k++) {
        const cell = cellOf(ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps);
        if (cell === last) continue;
        last = cell;
        const list = this.cells.get(cell);
        if (list) list.push([road, i]);
        else this.cells.set(cell, [[road, i]]);
      }
    }
    for (const road of roads) for (const way of road.isOneWay ? [1] as const : [1, -1] as const) {
      const at = way > 0 ? 0 : road.points.length - 2;
      const end = this.keyOf(x + road.points[at]!, z + road.points[at + 1]!);
      const list = this.ends.get(end);
      if (list) list.push({ road, way });
      else this.ends.set(end, [{ road, way }]);
    }
  }

  private keyOf(x: number, z: number) { return `${Math.round(x / 9)} ${Math.round(z / 9)}`; }

  /**
   * The road at a place for somebody who drives in this direction, and their lane on it. The way of a truck comes from the route planner,
   * which knows each bend exactly, while the streets here are a bit simpler, so both can be some metres apart. `last` is the road before.
   */
  laneAt(x: number, z: number, dx: number, dz: number, last: object | null): OnRoad | null {
    let [best, found] = [30, null as OnRoad | null];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [road, i] of this.cells.get(cellOf(x, z, a, b)) ?? []) {
      const { points, along, decks, cx, cz } = road;
      const [ax, az] = [cx + points[i * 2 - 2]!, cz + points[i * 2 - 1]!];
      const long = along[i]! - along[i - 1]! || 1;
      const [ux, uz] = [(cx + points[i * 2]! - ax) / long, (cz + points[i * 2 + 1]! - az) / long];
      const straight = ux * dx + uz * dz;
      // Nobody drives against a road for one direction, or turns into one that only crosses.
      if (road.isOneWay ? straight < 0.45 : Math.abs(straight) < 0.45) continue;
      const t = Math.max(0, Math.min(long, (x - ax) * ux + (z - az) * uz));
      const [px, pz] = [ax + ux * t, az + uz * t];
      const far = Math.hypot(px - x, pz - z) + (1 - Math.abs(straight)) * 22 - (road === last ? 3.5 : 0);
      if (far >= best) continue;
      const way = straight < 0 ? -1 : 1;
      const [from, to] = decks ? [decks[i - 1]!, decks[i]!] : [NaN, NaN];
      best = far;
      found = { road, dx: ux * way, dz: uz * way, x: px - uz * way * road.side, z: pz + ux * way * road.side, deck: Number.isNaN(from) ? to : Number.isNaN(to) ? from : from + (to - from) * (t / long) };
    }
    return found;
  }

  /** Moves everything on, and places it around the middle of the view. */
  step(seconds: number, middle: { x: number; z: number }, reach: number, heightAt: (x: number, z: number) => number | null, base: { x: number; z: number }, isClosed: (gate: string) => boolean): void {
    this.since += seconds;
    if (this.since > 0.5 || this.count !== this.tiles.size) {
      [this.since, this.count, this.near] = [0, this.tiles.size, []];
      this.corners.clear();
      for (const tile of this.tiles.values()) for (const road of tile.roads) {
        if (Math.hypot(road.x - middle.x, road.z - middle.z) > reach + road.long / 2) continue;
        this.near.push(road);
        this.corners.set(road, tile);
      }
    }
    const { near, corners } = this;
    this.vehicles = this.vehicles.filter((v) => corners.has(v.road));
    const busy = near.filter((r) => r.isBusy && r.long > 30);
    const total = busy.reduce((sum, r) => sum + r.long, 0);
    const wanted = Math.min(this.most, Math.round(total / 130));
    for (let k = 0; this.vehicles.length < wanted && k < 40; k++) {
      let at = Math.random() * total;
      const road = busy.find((r) => (at -= r.long) < 0);
      if (road) this.vehicles.push({ road, at: Math.random() * road.long, way: road.isOneWay || Math.random() < 0.5 ? 1 : -1, speed: 0.85 + 0.3 * Math.random(), isTruck: Math.random() < 0.22 });
    }
    this.vehicles.length = Math.min(this.vehicles.length, wanted);
    if (!this.mine || !this.vehicles.includes(this.mine)) {
      // The nearest vehicle on a road that goes on for a while becomes the own truck, so there always is one.
      const far = (v: Vehicle) => {
        const { x, z } = this.placeOf(v, corners.get(v.road)!);
        // Only where the land is there already
        return Math.hypot(x - middle.x, z - middle.z) + (v.road.long < 300 ? 3000 : 0) + (heightAt(x, z) === null ? 1e6 : 0);
      };
      this.mine = this.vehicles.reduce<Vehicle | null>((best, v) => (!best || far(v) < far(best) ? v : best), null);
      if (this.mine && far(this.mine) < 1e6) this.mine.isTruck = true;
      else this.mine = null;
    }
    this.ownPlace = null;
    const [counts, dark] = [{ cars: 0, trucks: 0 }, { cars: 0, trucks: 0 }];
    const onRoad = new Map<Road, Vehicle[]>();
    for (const v of this.vehicles) { const list = onRoad.get(v.road); if (list) list.push(v); else onRoad.set(v.road, [v]); }
    for (const v of this.vehicles) {
      // Nobody drives through a closed barrier or into somebody else.
      let free = Infinity;
      const front = v.isTruck ? 8.4 : 2.6;
      for (const { id, from, to } of v.road.gates) { const far = ((v.way > 0 ? from : to) - v.at) * v.way; if (far > 0 && far < free && isClosed(id)) free = far - 1.5; }
      for (const other of onRoad.get(v.road)!) { const far = (other.at - v.at) * v.way; if (other !== v && other.way === v.way && far > 0 && far - (other.isTruck ? 9.6 : 2.6) - 2 < free) free = far - (other.isTruck ? 9.6 : 2.6) - 2; }
      const wish = (seconds * this.quick * v.speed * v.road.kmh * (v.isTruck ? 0.85 : 1)) / 3.6;
      v.at += v.way * Math.max(0, Math.min(wish, wish * Math.max(0.08, (free - front) / (14 * this.quick)), free - front));
      if (v.at < 0 || v.at > v.road.long) {
        const corner = corners.get(v.road)!;
        const i = v.at < 0 ? 0 : v.road.points.length - 2;
        const next = (this.ends.get(this.keyOf(corner.x + v.road.points[i]!, corner.z + v.road.points[i + 1]!)) ?? []).filter((e) => e.road !== v.road && e.road.isBusy && corners.has(e.road));
        const chosen = next[Math.floor(Math.random() * next.length)];
        if (chosen) { v.road = chosen.road; v.way = chosen.way; v.at = chosen.way > 0 ? 0.1 : chosen.road.long - 0.1; }
        else if (v.road.isOneWay) v.at = 0.1;
        else { v.way = v.way > 0 ? -1 : 1; v.at = Math.max(0.1, Math.min(v.road.long - 0.1, v.at)); }
      }
      const { x, z, deck, ...straight } = this.placeOf(v, corners.get(v.road)!);
      // In a bend, a long vehicle looks from its back to its front, and not along the road below its middle.
      const reach = v.isTruck ? 5.5 : 1.4;
      const [a, b] = [reach, -reach].map((m) => this.placeOf({ ...v, at: Math.max(0.05, Math.min(v.road.long - 0.05, v.at + m * v.way)) }, corners.get(v.road)!)) as [ReturnType<Traffic['placeOf']>, ReturnType<Traffic['placeOf']>];
      const long = Math.hypot(a.x - b.x, a.z - b.z);
      const [dx, dz] = long > reach ? [(a.x - b.x) / long, (a.z - b.z) / long] : [straight.dx, straight.dz];
      const land = heightAt(x, z);
      const y = land === null ? null : Number.isNaN(deck) ? land : deck;
      if (y === null) { if (v === this.mine) this.mine = null; continue; }
      matrix.set(dx, 0, -dz, x - base.x, 0, 1, 0, y + 0.1, dz, 0, dx, z - base.z, 0, 0, 0, 1);
      if (v.isTruck) this.under[1].setMatrixAt(dark.trucks++, matrix);
      else this.under[0].setMatrixAt(dark.cars++, matrix);
      if (v === this.mine) { this.own.matrix.copy(matrix); this.own.matrixWorldNeedsUpdate = true; this.ownPlace = { x, z, dx, dz }; }
      else if (v.isTruck) this.trucks.setMatrixAt(counts.trucks++, matrix);
      else this.cars.setMatrixAt(counts.cars++, matrix);
    }
    this.own.visible &&= this.ownPlace !== null;
    this.cars.count = counts.cars;
    this.trucks.count = counts.trucks;
    this.cars.instanceMatrix.needsUpdate = this.trucks.instanceMatrix.needsUpdate = true;
    [dark.cars, dark.trucks].forEach((count, i) => { this.under[i]!.count = count; this.under[i]!.instanceMatrix.needsUpdate = true; });
  }

  private placeOf({ road, at, way }: Vehicle, corner: { x: number; z: number }): { x: number; z: number; dx: number; dz: number; deck: number } {
    const { points, along, decks } = road;
    let [low, high] = [0, along.length - 1];
    while (high - low > 1) { const m = (low + high) >> 1; if (along[m]! <= at) low = m; else high = m; }
    const long = along[high]! - along[low]! || 1;
    const t = (at - along[low]!) / long;
    const [ax, az, bx, bz] = [points[low * 2]!, points[low * 2 + 1]!, points[high * 2]!, points[high * 2 + 1]!];
    const [dx, dz] = [((bx - ax) / long) * way, ((bz - az) / long) * way];
    const [from, to] = decks ? [decks[low]!, decks[high]!] : [NaN, NaN];
    const deck = Number.isNaN(from) ? to : Number.isNaN(to) ? from : from + (to - from) * t;
    return { x: corner.x + ax + (bx - ax) * t - dz * road.side, z: corner.z + az + (bz - az) * t + dx * road.side, dx, dz, deck };
  }
}
