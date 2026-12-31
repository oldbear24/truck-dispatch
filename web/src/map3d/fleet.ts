import { Group } from 'three';
import { Model } from '../garage/models/model';
import type { OnLand } from '../map/land';

// The real vehicles of the game on their roads, with their own paint. A model is only there from near by, because from far away one sees no more than its sign.

/** So near, in metres from the camera, a vehicle has a model, and so many of them can be there at once. */
const [seenFrom, most] = [2600, 14];
/** Metres to the right of the middle of the road. */
const lane = 1.9;

interface Shown { look: string; group: Group; parts: Model[] }
export interface Places { toLand: (at: readonly [number, number]) => { x: number; z: number }; /** The road at a place, on a bridge or on the land. */ heightAt: (x: number, z: number, dx: number, dz: number) => number | null; base: { x: number; z: number }; camera: { x: number; y: number; z: number }; lamps: number }

export class Fleet {
  readonly group = new Group();
  private shown = new Map<number, Shown>();

  show(vehicles: readonly OnLand[], { toLand, heightAt, base, camera, lamps }: Places): void {
    const near = vehicles.map((v) => { const p = toLand(v.at); return { v, p, far: Math.hypot(p.x - base.x - camera.x, p.z - base.z - camera.z, camera.y) }; })
      .filter(({ far }) => far < seenFrom).sort((a, b) => a.far - b.far).slice(0, most);
    const ids = new Set(near.map(({ v }) => v.id));
    for (const [id, shown] of this.shown) if (!ids.has(id)) this.forget(id, shown);
    // A model needs some milliseconds, so there is only one new one in each picture.
    let isBusy = false;
    for (const { v, p } of near) {
      let shown = this.shown.get(v.id);
      if (shown && shown.look !== v.look && !isBusy) { this.forget(v.id, shown); shown = undefined; }
      if (!shown) {
        if (isBusy) continue;
        isBusy = true;
        const trailer = v.trailer();
        const parts = [Model.of(v.vehicle()), ...(trailer ? [Model.of(trailer, null, true)] : [])];
        const group = new Group();
        group.add(...parts.map((m) => m.group));
        this.shown.set(v.id, shown = { look: v.look, group, parts });
        this.group.add(group);
      }
      const turnTo = (to: { x: number; z: number }, from: { x: number; z: number }) => (Math.hypot(to.x - from.x, to.z - from.z) > 0.4 ? Math.atan2(from.z - to.z, to.x - from.x) : null);
      const turn = (v.ahead && turnTo(toLand(v.ahead), p)) ?? shown.parts[0]!.group.rotation.y;
      const back = (v.behind && turnTo(p, toLand(v.behind))) ?? turn;
      const side = v.ahead ? lane : 0;
      const y = heightAt(p.x, p.z, Math.cos(turn), -Math.sin(turn));
      shown.group.visible = y !== null;
      if (y === null) continue;
      shown.group.position.set(p.x - base.x + Math.sin(turn) * side, y + 0.12, p.z - base.z + Math.cos(turn) * side);
      shown.parts.forEach((part, i) => { part.group.rotation.y = i ? back : turn; part.setLamps(lamps); });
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
