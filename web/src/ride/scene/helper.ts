import { Color, Group, type Mesh, type MeshBasicMaterial, type BufferGeometry, Points, type PointsMaterial } from 'three';
import { Model } from '../../garage/models/model';
import { buildService, isOld, serviceAxles, serviceBeacons, wornBy } from '../../garage/models/service';
import { type Helper as Plan, helperAt, mechanicAt, sideOf } from '../helper';
import type { Clock } from '../stand';
import type { Glow } from './batches';
import { Mechanic } from './driver';
import { castShadow, letRoll, radius } from './truck';

const orange = new Color('#ff8a1c');
const scaled = new Color();

/** Tells where a place is, in metres ahead of the broken truck and to the right of its lane. */
export type PlaceOf = (ahead: number, side: number) => { x: number; y: number; z: number; turn: number };

/** The service truck behind a broken vehicle, with its beacons and its mechanic. Its materials are those of the garage, like those of the truck. */
export class Helper {
  readonly group = new Group();
  private readonly model: Model;
  private readonly shadow: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly mechanic: Mechanic;
  private readonly roll = { value: 0 };

  constructor(private plan: Plan) {
    const worn = wornBy(plan.look);
    this.model = new Model(buildService(plan.look), [worn]);
    letRoll(this.model, this.roll);
    this.shadow = castShadow(this.model, buildService(plan.look, true));
    const letters = [...(plan.look.sign ?? plan.look.kind)].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 10_000, 7);
    this.mechanic = new Mechanic({ face: letters, age: 27 + (letters % 30) }, isOld(plan.look) ? '#4a5a6b' : worn.paint!.main === '#f2f5f6' ? '#2f5d94' : worn.paint!.main!);
    this.group.add(this.model.group, this.mechanic.group);
  }

  /** `placeOf` counts from the point where `group` stands. */
  update(clock: Clock, placeOf: PlaceOf, flashes: Glow, seconds: number, { lamps, glow }: { lamps: number; glow: number }): void {
    const { plan, model, mechanic } = this;
    const pose = helperAt(plan, clock);
    model.group.visible = pose.isThere;
    if (pose.isThere) {
      const axle = (along: number) => placeOf(pose.ahead + along, sideOf(plan, pose.ahead + along, pose.isLeaving));
      const [from, to] = [axle(serviceAxles.drive), axle(serviceAxles.steer)];
      const long = Math.hypot(to.x - from.x, to.z - from.z);
      const [turn, tilt] = [Math.atan2(from.z - to.z, to.x - from.x), Math.atan2(to.y - from.y, long)];
      const back = -serviceAxles.drive;
      model.group.position.set(from.x + Math.cos(turn) * back, from.y + back * Math.tan(tilt), from.z - Math.sin(turn) * back);
      model.group.rotation.set(0, turn, tilt, 'YZX');
      this.roll.value = (((pose.ahead % 1000) + 1000) / radius) % (Math.PI * 2);
      model.setLamps(lamps);
      for (const shape of model.group.children) if (shape instanceof Points) (shape.material as PointsMaterial).size = glow;
      // Two on the left and two on the right in turns, each time with a short second flash
      serviceBeacons[isOld(plan.look) ? 'old' : 'modern'].forEach(([x, y, z], i) => {
        const t = (seconds * 1.15 + (i % 2) * 0.5) % 1;
        const bright = Math.max(0, 1 - Math.abs(t - 0.08) / 0.08, 0.8 * (1 - Math.abs(t - 0.3) / 0.07));
        if (bright < 0.03) return;
        const at = model.group.position;
        const [ahead, up] = [x * Math.cos(tilt) - y * Math.sin(tilt), y * Math.cos(tilt) + x * Math.sin(tilt)];
        flashes.add(at.x + ahead * Math.cos(turn) + z * Math.sin(turn), at.y + up, at.z - ahead * Math.sin(turn) + z * Math.cos(turn), (1.7 + 1.1 * lamps) * (0.6 + 0.4 * bright), scaled.copy(orange).multiplyScalar(bright));
      });
    }
    const man = mechanicAt(plan, clock);
    mechanic.group.visible = man !== null;
    if (!man) return;
    const { x, y, z, turn } = placeOf(man.ahead, man.side);
    mechanic.group.position.set(x, y, z);
    mechanic.group.rotation.y = turn + (man.turn * Math.PI) / 180;
    mechanic.move(man, seconds);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
    this.model.dispose();
    this.mechanic.dispose();
  }
}
