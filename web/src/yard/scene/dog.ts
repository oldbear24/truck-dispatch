import { type Act, pauseBefore, poseAt, type Rest, resting, type Script, scriptFor } from '../dog';
import { createDog, type Dog as Model } from '../models/dog';
import type { Bed } from '../plan';

/** Colleague in the scene. He does one thing after another, and tells how long he rests in between. */
export class Dog {
  private model: Model = createDog();
  private rest: Rest = { bed: 'blanket', isAwake: false };
  private script: Script | null = null;
  private seconds = 0;
  /** What he does next. Only the latest wish of each kind counts. */
  private wishes = new Map<Act['do'], Act>();
  /** How often he has lifted his head or put it down. */
  private count = 0;

  constructor(private onRest: (bed: Bed | null) => void) {
    this.model.pose(resting(this.rest));
  }

  get mesh() {
    return this.model.mesh;
  }

  get isMoving(): boolean {
    return this.script !== null;
  }

  /** He is up and about, so nobody should drive now. */
  get isWalking(): boolean {
    return this.script?.isWalk ?? false;
  }

  /** Seconds until he does something on his own. */
  get pause(): number {
    return pauseBefore(this.count, this.rest.isAwake);
  }

  /** The bed where he should lie. Without moving, he is there at once. Returns true when he is somewhere else until then. */
  setBed(bed: Bed, mayMove: boolean): boolean {
    if (!mayMove) {
      if (this.rest.bed === bed && !this.script) return false;
      this.lie({ bed, isAwake: false });
      return true;
    }
    const goal = this.wishes.get('move');
    if ((goal?.do === 'move' ? goal.to : this.script?.after.bed ?? this.rest.bed) === bed) return false;
    this.wish({ do: 'move', to: bed });
    return true;
  }

  wish(act: Act): void {
    this.wishes.set(act.do, act);
  }

  /** Lifts his head, or puts it down again. */
  stir(): void {
    this.count++;
    this.wish({ do: this.rest.isAwake ? 'sleep' : 'wake' });
  }

  /** Starts the next wish. While somebody drives, he only does what he can do in his bed. */
  start(isSafe: boolean): void {
    if (this.script) return;
    for (const [kind, act] of this.wishes) {
      const script = scriptFor(this.rest, act);
      if (script.isWalk && !isSafe) continue;
      this.wishes.delete(kind);
      if (!script.steps.length) continue;
      this.script = script;
      this.seconds = 0;
      if (script.isWalk) this.onRest(null);
      return;
    }
  }

  move(seconds: number): void {
    if (!this.script) return;
    this.seconds += seconds;
    this.model.pose(poseAt(this.script, this.seconds));
    if (this.seconds < this.script.seconds) return;
    const { after, isWalk } = this.script;
    this.script = null;
    this.rest = after;
    if (isWalk) this.onRest(after.bed);
  }

  /** Puts him to sleep where he should be, without moving. */
  settle(): void {
    const goal = this.wishes.get('move');
    this.lie({ bed: goal?.do === 'move' ? goal.to : this.script?.after.bed ?? this.rest.bed, isAwake: false });
  }

  private lie(rest: Rest): void {
    this.wishes.clear();
    this.script = null;
    this.rest = rest;
    this.model.pose(resting(rest));
    this.onRest(rest.bed);
  }
}
