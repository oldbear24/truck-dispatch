import { Group } from 'three';
import { craneAt as cranePlace, createArm, createCable, createDigger, createLoad, createWorker, diggerAt } from '../models/site';
import { freeShapes } from '../models/kit';
import type { YardPlan } from '../plan';
import { craneHeight, type PlotView } from '../plots';
import { craneAt, diggerTurn, helmets, workersAt, type Working } from '../work';

interface Site { plot: Working; arm: Group; cable: Group; load: Group; digger: Group | null; workers: Group[] }

/** Seconds of work before a pause, in which nothing is drawn. Many players leave the page open beside another game. */
const shift = 14;
const breaks = { short: 3.5, long: 40 };
/** After so many shifts without a touch, the breaks get longer. */
const patience = 12;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const isWorking = (plot: PlotView): plot is Working => plot.kind !== null && plot.site !== null;

/** Everything that moves on the building sites. All of it stands still between two shifts. */
export class Sites {
  readonly group = new Group();
  private sites: Site[] = [];
  /** At first, and for good where nothing moves, the crane holds its load over the building. */
  private seconds = 14;
  private left = 0;
  private shifts = 0;

  set(plan: YardPlan, plots: readonly PlotView[]): void {
    this.dispose();
    this.sites = plots.flatMap((plot, i) => (isWorking(plot) ? this.build(plan, i, plot) : []));
    this.pose();
    if (!this.sites.length) this.left = 0;
  }

  get isMoving(): boolean {
    return this.left > 0;
  }

  /** Seconds until the next shift, or null when nobody builds. */
  get pause(): number | null {
    return this.sites.length ? (this.shifts > patience ? breaks.long : breaks.short) : null;
  }

  start(): void {
    if (this.sites.length) this.left = shift;
    this.shifts++;
  }

  /** Somebody is looking. */
  cheer(): void {
    this.shifts = 0;
  }

  rest(): void {
    this.left = 0;
  }

  move(seconds: number): void {
    if (this.left <= 0) return;
    this.left -= seconds;
    this.seconds += seconds;
    this.pose();
  }

  dispose(): void {
    freeShapes(this.group);
    this.group.clear();
    this.sites = [];
  }

  private build(plan: YardPlan, index: number, plot: Working): Site {
    const { x, z, turn } = plan.plots[index]!;
    const all = new Group();
    all.position.set(x, 0, z);
    all.rotation.y = radians(turn);
    const [arm, cable, load] = [createArm(), createCable(), createLoad(plot.site.step)];
    arm.position.set(cranePlace.x, craneHeight(plot.kind, plot.site.level), cranePlace.z);
    arm.add(cable, load);
    const digger = plot.site.step === 1 && !plot.level ? createDigger() : null;
    digger?.position.set(diggerAt.x, 0, diggerAt.z);
    const workers = helmets.map(createWorker);
    all.add(arm, ...(digger ? [digger] : []), ...workers);
    this.group.add(all);
    return { plot, arm, cable, load, digger, workers };
  }

  private pose(): void {
    this.sites.forEach(({ plot, arm, cable, load, digger, workers }, i) => {
      const seconds = this.seconds + i * 11; // two sites do not work in step
      const crane = craneAt(plot, seconds);
      arm.rotation.y = radians(crane.turn);
      cable.position.x = load.position.x = -crane.reach;
      cable.scale.y = crane.cable;
      load.position.y = -crane.cable;
      load.children[0]!.visible = crane.hasLoad;
      if (digger) digger.rotation.y = radians(diggerTurn(seconds));
      workersAt(plot, seconds).forEach(({ x, y, z, turn, nod }, k) => {
        workers[k]!.position.set(x, y, z);
        workers[k]!.rotation.set(0, radians(turn), radians(nod));
      });
    });
  }
}
