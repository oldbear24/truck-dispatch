import { modelOf } from '../catalogue/vehicles';
import { onSprings, setArea } from './area';
import { addBozenaCab } from './bozena';
import type { Cab, Job } from './cab';
import { addModernCab, type ModernBrand } from './cabs';
import { addChassis, addExhaust, addLines, addRearEnd, addSides, type Frame, wheelRadius } from './chassis';
import { addExtras } from './extras';
import { addBlanket } from './found';
import { dark, plastic } from './looks';
import { addMurmelCab } from './murmel';
import { addPelikanCab } from './pelikan';
import { addUnder } from './under';

/** Where the axles are. The origin is below the plate that carries the trailer. */
export function frameOf(model: Job['vehicle']['model']): Frame {
  if (model === 'heavy') return { front: 4.75, rear: -1.45, steer: 3.68, drive: [0.55, -0.68], room: [1.3, 2.6] };
  if (model === 'murmel') return { front: 4.9, rear: -0.95, steer: 4.0, drive: [0], room: [0.74, 2.14] };
  if (model === 'pelikan') return { front: 4.2, rear: -0.95, steer: 3.2, drive: [0], room: [0.74, 2.24] };
  if (model === 'bozena') return { front: 4.2, rear: -0.95, steer: 3.2, drive: [0], room: [0.74, 2.24] };
  return { front: 4.35, rear: -0.95, steer: 3.36, drive: [0], room: [0.74, 2.32] };
}

/** A truck that pulls a trailer. */
export function addTractor(job: Job): void {
  const { b, vehicle } = job;
  const { model } = vehicle;
  const frame = frameOf(model);
  const { steer, drive } = frame;
  addChassis(job, frame);
  if (vehicle.barn?.isCovered) {
    b.place([steer, 0, 0], {}, () => addBlanket(b, model));
    addSides(job, frame);
    addRearEnd(job, frame);
    return;
  }
  let cab!: Cab;
  onSprings(job, () => {
    b.place([steer, 0, 0], {}, () => {
      const old = { bozena: addBozenaCab, murmel: addMurmelCab, pelikan: addPelikanCab }[model as 'bozena'];
      cab = old ? old(job) : addModernCab(job, modelOf(model).brand as ModernBrand);
      addExtras(job, cab);
    });
    const { back } = cab.shell.at(cab.floor);
    // A cab is short, so stripes begin further in front and are wider.
    const long = cab.shell.at(cab.waist[0]).front - back;
    setArea(b, [steer + back + long * 0.12, steer + back + long * 1.5], cab.waist);
    addSides(job, frame);
    addExhaust(job, steer + back, cab.roof.y, frame.room);
    addFins(job, cab, steer);
    addLines(b, steer + cab.shell.at(1.78).back);
  });
  addRearEnd(job, frame);
  addUnder(b, { front: steer + cab.bumper.x - 0.15, steer, drive, radius: wheelRadius, outer: 1.19, height: 1.05, size: 1, battery: [frame.room[0] + 0.3, 0.5, 0.9] });
  b.anchor('tyres-1', [steer, 0.95, 1.15]).anchor('tyres-2', [drive[0]!, 1.0, 1.15]).anchor('body', [steer + 0.1, cab.waist[1] - 0.22, 1.23]);
  if (drive.length > 1) b.anchor('tyres-3', [drive[1]!, 1.0, 1.15]);
}

/** Side spoilers behind the cab that close the gap to the trailer. */
function addFins({ b, fitted }: Job, { shell, floor, roof }: Cab, steer: number): void {
  if (fitted.sides !== 'side-fins') return;
  const { back, half } = shell.at(floor);
  const x = steer + back;
  const top = roof.y - 0.16;
  const [paint, look] = b.paint();
  const upper = shell.at(top - 0.2).half;
  b.mirrored(() => b.shaped((p) => { p.z += (upper - half) * Math.max(0, (p.y - 1.5) / (top - 1.5)); }, () => {
    b.profile([[x + 0.01, 1.1], [x + 0.01, top], [x - 0.3, top - 0.12], [x - 0.36, top - 0.4], [x - 0.36, 1.1]], 0.05, paint, look, 0.012, half - 0.035);
    b.fine(() => b.box([0.03, top - 1.6, 0.03], [x - 0.375, 1.15, half - 0.035], dark, plastic));
  }));
}
