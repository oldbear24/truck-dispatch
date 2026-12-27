import { conditionOf } from '../catalogue/maintenance';
import { addBozenaCab } from './bozena';
import type { Cab, Job } from './cab';
import { addChassis, addExhaust, addLines, addRearEnd, addSides, type Frame, wheelRadius } from './chassis';
import { addExtras } from './extras';
import { addUnder } from './under';

/** The two heights where the paint schemes change colour, and the length over which slanted stripes and waves run. */
export function setArea({ b }: Job, back: number, front: number, [low, belt]: [number, number]): void {
  const height = (belt - low) / 0.33;
  b.coat.area = [back, low - 0.34 * height, front - back, height];
}

/** Tired springs let one side hang down. */
export function onSprings({ b, vehicle }: Job, build: () => void): void {
  const isTired = !b.isSmall && conditionOf(vehicle.condition, 'suspension') < 30;
  b.place([0, isTired ? -0.035 : 0, 0], { x: isTired ? 1.3 : 0, z: isTired ? -0.4 : 0 }, build);
}

/** A truck that pulls a trailer. The origin is below the plate that carries it. */
export function addTractor(job: Job): void {
  const { b } = job;
  const steer = 3.2;
  const frame: Frame = { front: steer + 1.0, rear: -0.95, steer, drive: [0], room: [0.74, 2.24] };
  addChassis(job, frame);
  let cab!: Cab;
  onSprings(job, () => {
    b.place([steer, 0, 0], {}, () => {
      cab = addBozenaCab(job);
      addExtras(job, cab);
    });
    const { back } = cab.shell.at(cab.floor);
    const front = cab.shell.at(cab.waist[0]).front;
    setArea(job, steer + back, steer + front, cab.waist);
    addSides(job, frame);
    addExhaust(job, steer + back, cab.roof.y, frame.room);
    addLines(b, steer + back);
  });
  addRearEnd(job, frame);
  addUnder(b, { front: steer + 1.05, steer, drive: frame.drive, radius: wheelRadius, outer: 1.19, height: 1.05, size: 1, battery: [1.1, 0.5, 0.9] });
  b.anchor('tyres-1', [steer, 0.95, 1.15]).anchor('tyres-2', [0, 1.0, 1.15]).anchor('body', [steer + 0.1, 1.6, 1.22]);
}
