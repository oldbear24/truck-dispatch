import { move, type Motion } from './motion';
import { ease, type Path, placeAt, sampleAt, shorter, speedAt, step } from './path';
import { type Clock, type Layout, layoutOf, type Road, sideAt } from './stand';
import { drivenAt, type RideStage, stageOf, stands } from './stages';

// Brings the plan of a trip onto the road: where the truck is, where it stops, and what stands there. All of it is plain numbers.

/** A place where the truck stops, with everything around it. */
export interface Stop { key: string; stage: RideStage; layout: Layout; /** The sample where the truck stands. */ at: number }

/** Tells about the road at a sample, and null where it is not loaded yet. */
export interface Ground { road: Road; /** There is room beside the road, without a bridge or a tunnel. */ isFree: boolean }

/** Samples: from this far away, one can see what stands at the road. */
const sight = 125;
/** Milliseconds: whoever sees a stop that began less than this ago, sees the truck brake. */
const fresh = 25_000;
const keyOf = ({ kind, startsAt }: RideStage) => `${kind} ${startsAt}`;
const looksOf = ({ cause, helpAt, isQuick, tonnes, isTooHeavy }: RideStage) => JSON.stringify([cause, helpAt, isQuick, tonnes, isTooHeavy]);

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

  /** `groundAt` tells about a sample, and `trailer` is the model behind the truck. */
  constructor(private path: Path, private plan: Plan, private groundAt: (at: number) => Ground | null, private trailer: string | null) {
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
    this.choose(now, goal.at, isFirst);
    const { stop } = this;
    const hold = stop && !this.isFree(now) && (this.motion.at < stop.at + 0.5 || (isFirst && stop.stage.startsAt <= now)) ? stop.at : null;
    if (isFirst && hold !== null && stop!.stage.startsAt <= now) this.motion = { at: hold, speed: 0 };
    else this.motion = move(this.motion, { ...goal, hold }, seconds);
    return this.motion;
  }

  /** Whether the way is free again after the stop. */
  private isFree(now: number): boolean {
    const { stage, layout } = this.stop!;
    return now >= stage.endsAt + layout.clears * 1000;
  }

  private choose(now: number, target: number, isFirst: boolean): void {
    const stages = this.stages();
    const { at, speed } = this.motion!;
    if (this.stop) {
      const fresher = stages.find((s) => keyOf(s) === this.stop!.key);
      if (fresher && looksOf(fresher) !== looksOf(this.stop.stage)) {
        const ground = this.groundAt(this.stop.at);
        if (ground) this.set({ ...this.stop, stage: fresher, layout: layoutOf(fresher, ground.road, this.trailer, Math.round(this.stop.at)) });
      } else if (fresher) this.stop.stage = fresher;
      // A stop that is gone from the plan is over.
      else if (this.stop.stage.endsAt > now) this.stop.stage = { ...this.stop.stage, endsAt: now };
      const isBehind = at > this.stop.at + 48;
      const isLost = Math.abs(at - this.stop.at) > 2.5 * sight;
      if ((isBehind && this.isFree(now)) || isLost) this.set(null);
      else return;
    }
    const current = stageOf(stages, now);
    const next = current && stands(current) && now < current.endsAt ? current : stages.find((s) => stands(s) && s.startsAt > now);
    if (!next) return;
    const isNow = next.startsAt <= now;
    // Nobody knows about a breakdown before it happens. The truck needs its way to brake, and what stands there comes into view far ahead.
    const isSurprise = isNow && !isFirst && now - next.startsAt < fresh && speed > 4;
    const room = (speed * speed) / 4.6 + (next.kind === 'repair' ? 30 : 115);
    const planned = sampleAt(this.path, next.from);
    const least = isFirst && isNow ? 0 : at + (isSurprise ? room : isNow ? 0 : (speed * speed) / 4.6 + 20) / step;
    const wish = isNow && !isSurprise && !isFirst ? Math.max(target, at) : isSurprise ? Math.max(least, planned) : planned;
    if (!isNow && wish - at > sight) return;
    const spot = this.find(Math.max(wish, least), least, next);
    if (!spot) return;
    this.set({ key: keyOf(next), stage: next, layout: layoutOf(next, spot.ground.road, this.trailer, Math.round(spot.at)), at: spot.at });
  }

  /** The closest place with enough room beside the road. Null while the road is not loaded. */
  private find(wish: number, least: number, stage: RideStage): { at: number; ground: Ground } | null {
    const first = this.groundAt(wish);
    if (!first) return null;
    const needsRoom = stage.kind !== 'trouble';
    const reach = stage.kind === 'repair' ? 6 : 26;
    for (let far = 0; far <= 136; far += 2) {
      for (const at of far ? [wish + far, wish - far] : [wish]) {
        if (at < least || at > this.path.count - 1) continue;
        const around = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((part) => this.groundAt(Math.max(0, at + part * reach)));
        if (around.every((g) => g && (g.isFree || !needsRoom))) return { at, ground: around[4]! };
      }
    }
    return { at: Math.max(least, Math.min(wish, this.path.count - 1)), ground: first };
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
    const isThere = this.motion !== null && this.motion.at > at - 0.1;
    return {
      since: isThere ? Math.max(0, seconds(stage.startsAt, now)) : -1, left: now >= stage.endsAt ? seconds(stage.endsAt, now) : null,
      help: stage.helpAt == null ? Infinity : seconds(now, stage.helpAt), rest: seconds(now, stage.endsAt),
    };
  }

  /** Whether the truck stands because of the stop. */
  get isStanding(): boolean {
    return this.stop !== null && this.motion !== null && this.motion.speed < 0.05 && Math.abs(this.motion.at - this.stop.at) < 0.1;
  }
}
