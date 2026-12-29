import { Group } from 'three';
import { craneAt as cranePlace, createArm, createCable, createDigger, createLoad, createWorker, diggerAt } from '../models/site';
import { freeShapes } from '../models/kit';
import { createRoller } from '../models/growth';
import { yard, type YardPlan } from '../plan';
import { craneHeight, type PlotView, type SiteStep } from '../plots';
import { craneAt, diggerTurn, helmets, rollerAt, strollAt, workersAt, type Working } from '../work';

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
  /** On new land beside the yard. */
  private land: { plan: YardPlan; roller: Group | null; workers: Group[] } | null = null;
  /** At first, and for good where nothing moves, the crane holds its load over the building. */
  private seconds = 14;
  private left = 0;
  private shifts = 0;

  set(plan: YardPlan, plots: readonly PlotView[], growth: SiteStep | null): void {
    this.dispose();
    if (growth) {
      this.land = { plan, roller: growth > 1 ? createRoller() : null, workers: helmets.slice(0, 2).map((helmet) => createWorker(helmet)) };
      this.group.add(...(this.land.roller ? [this.land.roller] : []), ...this.land.workers);
    }
    this.sites = plots.flatMap((plot, i) => (isWorking(plot) ? this.build(plan, i, plot) : []));
    this.pose();
    if (!this.isAny) this.left = 0;
  }

  private get isAny(): boolean {
    return this.sites.length > 0 || this.land !== null;
  }

  get isMoving(): boolean {
    return this.left > 0;
  }

  /** Seconds until the next shift, or null when nobody builds. */
  get pause(): number | null {
    return this.isAny ? (this.shifts > patience ? breaks.long : breaks.short) : null;
  }

  start(): void {
    if (this.isAny) this.left = shift;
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
    this.land = null;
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
    const workers = helmets.map((helmet) => createWorker(helmet));
    all.add(arm, ...(digger ? [digger] : []), ...workers);
    this.group.add(all);
    return { plot, arm, cable, load, digger, workers };
  }

  private pose(): void {
    if (this.land) {
      const { plan, roller, workers } = this.land;
      const { z, turn } = rollerAt(plan.back + 5, yard.front - 6, this.seconds);
      roller?.position.set(plan.left - 12.5, 0.08, z);
      if (roller) roller.rotation.y = radians(turn);
      workers.forEach((worker, i) => {
        const at = strollAt([plan.left - 21 + i * 13, plan.left - 15 + i * 9], 0.05, i ? 11 : -14, this.seconds, 22, i * 8);
        worker.position.set(at.x, at.y, at.z);
        worker.rotation.y = radians(at.turn);
      });
    }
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
