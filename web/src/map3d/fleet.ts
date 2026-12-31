import { Group } from 'three';
import { Model } from '../garage/models/model';
import type { OnLand } from '../map/land';
import { middleOfTruck } from '../yard/plan';
import type { Bay } from './spots';

// The real vehicles of the game on their roads, with their own paint. A model is only there from near by, because from far away one sees no more than its sign.

/** So near, in metres from the camera, a vehicle has a model, and so many of them can be there at once. */
const [seenFrom, most] = [2600, 14];
/** From the driven axle of a truck, in metres along its road: to its front axle, and to the axles of its trailer. */
const [ahead, behind] = [4, -9.5];

interface Spot { x: number; z: number; y: number }
interface Shown { look: string; group: Group; parts: Model[]; /** How far each of its three points stands beside the way of the planner, and on which road. */ beside: { x: number; z: number; road: object | null }[]; turns: [number, number] }
export interface Places {
  toLand: (at: readonly [number, number]) => { x: number; z: number };
  /** The lane of a road at a place, for somebody who drives in a direction. */
  laneAt: (x: number, z: number, dx: number, dz: number, last: object | null) => { x: number; z: number; deck: number; road: object } | null;
  heightAt: (x: number, z: number) => number | null;
  /** The ramp or the parking place of a vehicle that stands. */
  bayOf: (id: number) => Bay | null;
  base: { x: number; z: number };
  camera: { x: number; y: number; z: number };
  lamps: number;
  seconds: number;
}

export class Fleet {
  readonly group = new Group();
  private shown = new Map<number, Shown>();

  show(vehicles: readonly OnLand[], { toLand, laneAt, heightAt, bayOf, base, camera, lamps, seconds }: Places): void {
    const near = vehicles.flatMap((v) => { const at = v.at(0); if (!at) return []; const bay = bayOf(v.id); const p = bay ?? toLand(at); return [{ v, p, bay, far: Math.hypot(p.x - base.x - camera.x, p.z - base.z - camera.z, camera.y) }]; })
      .filter(({ far }) => far < seenFrom).sort((a, b) => a.far - b.far).slice(0, most);
    const ids = new Set(near.map(({ v }) => v.id));
    for (const [id, shown] of this.shown) if (!ids.has(id)) this.forget(id, shown);
    // A model needs some milliseconds, so there is only one new one in each picture.
    let isBusy = false;
    for (const { v, p, bay } of near) {
      let shown = this.shown.get(v.id);
      if (shown && shown.look !== v.look && !isBusy) { this.forget(v.id, shown); shown = undefined; }
      const isNew = !shown;
      if (!shown) {
        if (isBusy) continue;
        isBusy = true;
        const trailer = v.trailer();
        const parts = [Model.of(v.vehicle()), ...(trailer ? [Model.of(trailer, null, true)] : [])];
        const group = new Group();
        group.add(...parts.map((m) => m.group));
        this.shown.set(v.id, shown = { look: v.look, group, parts, beside: [0, 1, 2].map(() => ({ x: 0, z: 0, road: null })), turns: [0, 0] });
        this.group.add(group);
      }
      const { beside, turns, parts, group } = shown;
      if (bay) {
        const ahead = parts.length > 1 ? middleOfTruck : 0;
        group.visible = true;
        group.position.set(bay.x + Math.cos(bay.turn) * ahead - base.x, bay.y, bay.z - Math.sin(bay.turn) * ahead - base.z);
        turns[0] = turns[1] = bay.turn;
        for (const part of parts) { part.group.rotation.set(0, bay.turn, 0, 'YZX'); part.setLamps(0); }
        for (const old of beside) Object.assign(old, { x: 0, z: 0, road: null });
        continue;
      }
      const at = (later: number) => { const place = v.at(later); return place ? toLand(place) : p; };
      // How quick it is, in metres for each millisecond
      const pace = Math.hypot(at(120).x - at(-120).x, at(120).z - at(-120).z) / 240;
      const isMoving = pace > 0.0004;
      const spots = [ahead, 0, behind].map((metres, i): Spot | null => {
        const way = isMoving ? at(Math.max(-3000, Math.min(3000, metres / pace))) : p;
        const [from, to] = isMoving ? [at((metres - 3) / pace), at((metres + 3) / pace)] : [p, p];
        const long = Math.hypot(to.x - from.x, to.z - from.z);
        const [dx, dz] = long > 0.5 ? [(to.x - from.x) / long, (to.z - from.z) / long] : [Math.cos(turns[0]), -Math.sin(turns[0])];
        const lane = laneAt(way.x, way.z, dx, dz, beside[i]!.road);
        // It goes over to another road softly, as if somebody turned the wheel.
        const soft = isNew ? 1 : Math.min(1, seconds * 5);
        const mine = beside[i]!;
        mine.x += ((lane ? lane.x - way.x : 0) - mine.x) * soft;
        mine.z += ((lane ? lane.z - way.z : 0) - mine.z) * soft;
        mine.road = lane?.road ?? null;
        const [x, z] = [way.x + mine.x, way.z + mine.z];
        const y = lane && !Number.isNaN(lane.deck) ? lane.deck : heightAt(x, z);
        return y === null ? null : { x, z, y };
      });
      const [front, middle, back] = spots;
      group.visible = !!middle;
      if (!front || !middle || !back) continue;
      const turnTo = (to: Spot, from: Spot, old: number) => (Math.hypot(to.x - from.x, to.z - from.z) > 0.8 ? Math.atan2(from.z - to.z, to.x - from.x) : old);
      const tiltTo = (to: Spot, from: Spot) => { const long = Math.hypot(to.x - from.x, to.z - from.z); return long > 0.8 ? Math.max(-0.25, Math.min(0.25, Math.atan2(to.y - from.y, long))) : 0; };
      if (isMoving) [turns[0], turns[1]] = [turnTo(front, middle, turns[0]), turnTo(middle, back, turns[1])];
      group.position.set(middle.x - base.x, middle.y + 0.12, middle.z - base.z);
      parts.forEach((part, i) => { part.group.rotation.set(0, i ? turns[1] : turns[0], isMoving ? (i ? tiltTo(middle, back) : tiltTo(front, middle)) : 0, 'YZX'); part.setLamps(lamps); });
    }
  }

  private forget(id: number, { group, parts }: Shown): void {
    group.removeFromParent();
    for (const part of parts) part.dispose();
    this.shown.delete(id);
  }

  dispose(): void {
    for (const [id, shown] of this.shown) this.forget(id, shown);
  }
}
