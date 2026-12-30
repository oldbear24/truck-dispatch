import type { Ends } from './helper';
import { comfort, move, type Motion } from './motion';
import { ease, type Path, placeAt, sampleAt, shorter, speedAt, type Spot, spotAt, step } from './path';
import { type Clock, type Layout, layoutOf, type Road, sideAt } from './stand';
import { drivenAt, type RideStage, stageOf, stands } from './stages';

// Brings the plan of a trip onto the road: where the truck is, where it stops, and what stands there. All of it is plain numbers.

/** A place where the truck stops, with everything around it. */
export interface Stop { key: string; stage: RideStage; layout: Layout; /** The sample where the truck stands. */ at: number; /** How hard the truck brakes for it. */ brake: number; /** When it has to stand there, in milliseconds. */ until: number; /** It was chosen when one could already see the place well. */ isSudden: boolean }

/** Tells about the road at a sample, and null where it is not loaded yet. */
export interface Ground { road: Road; /** There is room beside the road, without a bridge or a tunnel. */ isFree: boolean; isTunnel?: boolean }

/** Samples: from this far away, one can see what stands at the road. */
const sight = 125;
/** Metres: closer than this, one would see that a house vanishes. */
const near = 150;
/** Milliseconds: whoever sees a stop that began less than this ago, sees the truck brake. */
const fresh = 25_000;
/** Milliseconds from the moment when something happens until the truck stands. */
const longest = 8000;
/** A truck that did not know of a stop is there after this many seconds at its full speed, which is half as much on average. */
const quick = 3.2;
const keyOf = ({ kind, startsAt }: RideStage) => `${kind} ${startsAt}`;
/** Milliseconds between two stages that follow without a drive. */
const atOnce = 1000;
const looksOf = ({ cause, helpAt, isQuick, help, tonnes, isTooHeavy }: RideStage) => JSON.stringify([cause, helpAt, isQuick, help, tonnes, isTooHeavy]);

/** What the page knows about the trip: all of its stages, or only the driving time that the truck has behind it. */
export interface Plan { stages?: () => readonly RideStage[]; driven?: () => number }

export class Course {
  motion: Motion | null = null;
  stop: Stop | null = null;
  /** Goes up with every change of what stands at the road. */
  version = 0;

  private readonly stages: () => readonly RideStage[];
  /** The driving time a moment ago, which tells whether the truck drives. */
  private mark: { now: number; driven: number } | null = null;
  private isMoving = false;
  /** When the truck has arrived at the stop. */
  private arrived: number | null = null;
  private isFar = false;

  /** `groundAt` tells about a sample, and `trailer` is the model behind the truck. */
  constructor(private path: Path, private plan: Plan, private groundAt: (at: number) => Ground | null, /** The model behind the truck. It decides how the truck is loaded. */ public trailer: string | null, private pace = 1, /** Where the vehicle ends, for those who come to help it. */ public ends?: Ends) {
    this.stages = plan.stages ?? (() => []);
  }

  /** Where the game has the truck, softly, and its speed in metres per second on the screen. */
  private target(now: number): { at: number; speed: number } {
    if (!this.plan.stages) return this.targetOf(this.plan.driven?.() ?? 0, now);
    const stages = this.stages();
    const looks = 24;
    const mean = (time: number) => {
      let sum = 0;
      for (let i = 0; i < looks; i++) sum += sampleAt(this.path, drivenAt(stages, time + (((i + 0.5) / looks - 0.5) * 2 * ease) / shorter));
      return sum / looks;
    };
    const half = 500;
    return { at: mean(now), speed: (mean(now + half) - mean(now - half)) * step };
  }

  /** Without stages, a truck stands while its driving time does not grow. */
  private targetOf(driven: number, now: number): { at: number; speed: number } {
    this.mark ??= { now, driven };
    if (now - this.mark.now > 250 || (this.motion === null && now > this.mark.now)) {
      this.isMoving = driven > this.mark.driven;
      this.mark = { now, driven };
    }
    return { at: placeAt(this.path, driven), speed: this.isMoving ? speedAt(this.path, driven) / 3.6 : 0 };
  }

  /** Goes on by some seconds. `now` is the real time in milliseconds. */
  advance(now: number, seconds: number): Motion {
    const goal = this.target(now);
    const isFirst = this.motion === null;
    this.motion ??= { ...goal };
    this.choose(now, isFirst);
    const { stop, pace } = this;
    const hold = stop && !this.isFree(now) && (this.motion.at < stop.at + 0.5 || (isFirst && stop.stage.startsAt <= now)) ? stop.at : null;
    if (isFirst && hold !== null && stop!.stage.startsAt <= now) {
      this.motion = { at: hold, speed: 0 };
      this.arrived = stop!.stage.startsAt;
    } else this.motion = move(this.motion, { ...goal, hold, pace, ...(stop && { brake: stop.brake }) }, seconds);
    if (this.isStanding) this.arrived ??= now;
    if (stop && hold !== null && now > stop.until && (stop.at - this.motion.at) * step > 12) this.isFar = true;
    return this.motion;
  }

  /** Whether the truck stands now or will do so soon. Then the ride needs to know the road around it. */
  isStopNear(now: number): boolean {
    return this.stages().some((s) => stands(s) && s.startsAt < now + fresh && s.endsAt > now);
  }

  /** The place is too far away to drive there in time. Then the picture gets dark for a moment, and `cut` puts the truck there. */
  get needsCut(): boolean {
    return this.isFar && this.stop !== null;
  }

  cut(): void {
    if (this.stop) this.motion = { at: this.stop.at, speed: 0 };
    this.isFar = false;
  }

  /** Whether the way is free again after the stop. */
  private isFree(now: number): boolean {
    const { stage, layout } = this.stop!;
    return now >= stage.endsAt + layout.clears * 1000;
  }

  private choose(now: number, isFirst: boolean): void {
    const stages = this.stages();
    const { at, speed } = this.motion!;
    if (this.stop) {
      const fresher = stages.find((s) => keyOf(s) === this.stop!.key);
      if (fresher && looksOf(fresher) !== looksOf(this.stop.stage)) {
        const ground = this.groundAt(this.stop.at);
        // The truck is already on its way to the side, so this stays.
        if (ground) this.set({ ...this.stop, stage: fresher, layout: { ...layoutOf(fresher, ground.road, this.trailer, Math.round(this.stop.at), ground.isFree, this.ends), aside: this.stop.layout.aside } });
      } else if (fresher) this.stop.stage = fresher;
      // A stop that is gone from the plan is over.
      else if (this.stop.stage.endsAt > now) this.stop.stage = { ...this.stop.stage, endsAt: now };
      // What comes next at the same place happens there, too, such as loading after the trailer was changed.
      const { stage: ending, at: here, layout: old } = this.stop;
      const after = now >= ending.endsAt && this.isStanding ? stages.find((s) => stands(s) && s.from === ending.from && s.startsAt >= ending.endsAt && s.startsAt < ending.endsAt + atOnce && s.endsAt > now) : undefined;
      const ground = after && this.groundAt(here);
      if (after && ground) {
        const layout = layoutOf(after, ground.road, this.trailer, Math.round(here), ground.isFree || after.kind === 'trouble', this.ends);
        if (layout.aside.side === old.aside.side) {
          this.set({ ...this.stop, key: keyOf(after), stage: after, layout });
          this.arrived = after.startsAt;
          return;
        }
      }
      const isBehind = at > this.stop.at + 48;
      const isLost = Math.abs(at - this.stop.at) > 2.5 * sight;
      if ((isBehind && this.isFree(now)) || isLost) this.leave();
      else return;
    }
    const current = stageOf(stages, now);
    const next = current && stands(current) && now < current.endsAt ? current : stages.find((s) => stands(s) && s.startsAt > now);
    if (!next) return;
    const isNow = next.startsAt <= now;
    const planned = sampleAt(this.path, next.from);
    const soft = comfort * this.pace;
    // Nobody knows about a breakdown before it happens. Then the truck brakes harder.
    const isSurprise = isNow && !isFirst && now - next.startsAt < fresh;
    const room = isSurprise ? Math.max(14, speed * quick) : (speed * speed) / (2 * soft) + 20;
    const least = isFirst && isNow ? 0 : at + room / step;
    const wish = isNow && !isFirst ? least : planned;
    if (!isNow && wish - at > sight) return;
    const ground = this.groundAt(Math.max(wish, least));
    if (!ground) return;
    // A workshop needs a straight place, if there is one.
    const straight = next.kind === 'service' ? this.find(Math.max(wish, least), least, next, at, true) : null;
    const spot = straight === null ? this.find(Math.max(wish, least), least, next, at) : straight;
    if (spot === undefined) return;
    const place = spot ?? { at: Math.max(least, Math.min(wish, this.path.last)), ground: { ...ground, isFree: false } };
    const layout = layoutOf(next, place.ground.road, this.trailer, Math.round(place.at), place.ground.isFree || next.kind === 'trouble', this.ends);
    const metres = (place.at - at) * step;
    const { aside } = layout;
    const isThere = isFirst && isNow;
    // The way to the side begins in front of the truck, also if that is late.
    const enter = isThere ? aside.enter : [Math.max(aside.enter[0], 1 - metres), Math.max(aside.enter[1], Math.min(-2, 26 - metres))] as const;
    const isTight = !isThere && enter[1] - enter[0] < 2.2 * Math.abs(aside.side) && aside.enter[1] < 0;
    this.leave();
    this.set({ key: keyOf(next), stage: next, layout: { ...layout, aside: { ...aside, enter } }, at: place.at, brake: Math.max(soft, (speed * speed) / (2 * Math.max(1, metres))), until: Math.max(next.startsAt, now) + longest, isSudden: !isThere && metres < near });
    // Half of its speed is the mean while it brakes, and it does not drive faster to get there.
    this.isFar = isNow && !isThere && (isTight || metres > Math.max(30, speed * 0.55 * (longest / 1000)));
  }

  /**
   * The closest place with enough room beside the road, better a little earlier than later. Null if there is none, and undefined
   * while a part of the road is not loaded.
   */
  private find(wish: number, least: number, stage: RideStage, from: number, isStraight = false): { at: number; ground: Ground } | null | undefined {
    // On a motorway, a breakdown needs only the hard shoulder, which bridges have, too.
    const isFine = ({ isFree, isTunnel, road }: Ground) => isFree || stage.kind === 'trouble' || (stage.kind === 'repair' && road.isWide && !isTunnel);
    const reach = stage.kind === 'repair' ? 6 : 26;
    const { last, count } = this.path;
    let isUnknown = false;
    for (let far = 0; far <= 136; far += 2) {
      for (const at of far ? [wish - far, wish + far * 0.7] : [wish]) {
        if (at < least || at > last || (isStraight && this.bendAt(at) > 0.12)) continue;
        const spots = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((part) => Math.max(0, Math.min(count - 1, at + part * reach)));
        const around = spots.map((i) => this.groundAt(i));
        if (around.every((g) => g && isFine(g))) return { at, ground: around[4]! };
        // The road behind the truck is already forgotten.
        if (around.some((g, i) => !g && spots[i]! >= from)) isUnknown = true;
      }
    }
    return isUnknown ? undefined : null;
  }

  /** How much the road turns around a place, in radians. */
  private bendAt(at: number): number {
    const [a, b, c] = [-24, 0, 24].map((metres) => spotAt(this.path, Math.max(0, Math.min(this.path.last, at + metres / step)))) as [Spot, Spot, Spot];
    const turn = (p: Spot, q: Spot) => Math.abs(Math.atan2(p.dx * q.dz - p.dz * q.dx, p.dx * q.dx + p.dz * q.dz));
    return turn(a, b) + turn(b, c);
  }

  private leave(): void {
    if (this.stop) this.set(null);
    this.arrived = null;
    this.isFar = false;
  }

  private set(stop: Stop | null): void {
    this.stop = stop;
    this.version++;
  }

  /** How far to the right of its lane the truck drives at a sample. */
  sideAt(at: number): number {
    return this.stop ? sideAt(this.stop.layout, (at - this.stop.at) * step) : 0;
  }

  /** What time it is for those around the stop. */
  clock(now: number): Clock {
    const { stage, at } = this.stop!;
    const seconds = (from: number, to: number) => (to - from) / 1000;
    return {
      since: this.arrived === null ? -1 : Math.max(0, seconds(this.arrived, now)), left: now >= stage.endsAt ? seconds(stage.endsAt, now) : null,
      help: stage.helpAt == null ? Infinity : seconds(now, stage.helpAt), rest: seconds(now, stage.endsAt), gone: this.motion === null ? 0 : Math.max(0, (this.motion.at - at) * step),
    };
  }

  /** Whether the truck stands because of the stop. */
  get isStanding(): boolean {
    return this.stop !== null && this.motion !== null && this.motion.speed < 0.05 && Math.abs(this.motion.at - this.stop.at) < 0.1;
  }
}
