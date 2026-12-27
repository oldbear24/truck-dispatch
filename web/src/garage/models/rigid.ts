import { onSprings, setArea } from './area';
import { type Cab, type Job } from './cab';
import { addModernCab } from './cabs';
import { addChassis, addExhaust, addRearEnd, addSides, type Frame, wheelRadius } from './chassis';
import { addExtras } from './extras';
import { blend } from './kit';
import { addBoxBody, addDoors } from './trailers';
import { addUnder } from './under';

const frame: Frame = { front: 2.9, rear: -3.2, steer: 2.0, drive: [-1.7], room: [-0.96, 1.16], outer: 1.12 };

/** A truck with its own box. The origin is in the middle between its axles. */
export function addRigid(job: Job): void {
  const { b, fitted } = job;
  const { steer, drive } = frame;
  addChassis(job, frame, false);
  let cab!: Cab;
  onSprings(job, () => {
    b.place([steer, 0, 0], {}, () => {
      cab = addModernCab(job, 'passero');
      addExtras(job, cab);
    });
    const { back } = cab.shell.at(cab.floor);
    const [nose, tail] = [steer + back - 0.1, -3.3];
    const [floor, roof] = [1.14, 3.35];
    addBoxBody(b, { nose, tail, floor, roof, half: 1.2, isSmooth: true });
    addDoors(b, { tail, floor, roof, half: 1.2 });
    b.box([nose - tail - 0.2, 0.14, 1.1], [(nose + tail) / 2, 0.99, 0], '#3a4149', { gloss: 0.3, rust: 0.8 });
    setArea(b, [tail, steer + 1.2], [1.42, 2.55]);
    addSides(job, frame);
    addExhaust(job, steer + back, roof, frame.room);
    const id = fitted['sticker-back'];
    if (id) b.mirrored(() => b.picture({ kind: 'sticker', id }, [0.85, 0.85], [tail + 0.95, 2.3, 1.213], [1, 0, 0], [0, 1, 0]));
    if (job.vehicle.sign) {
      const ink = fitted.scheme === 'scheme-plain' || fitted.scheme === 'scheme-twotone' ? b.coat.second : blend(b.coat.main, '#ffffff', 0.85);
      b.mirrored(() => b.picture({ kind: 'text', text: job.vehicle.sign!, style: 'bare', colours: ['', ink] }, [2.1, 0.5], [nose - 1.45, 2.05, 1.213], [1, 0, 0], [0, 1, 0]));
    }
  });
  addRearEnd(job, { ...frame, rear: -3.3 }, true);
  addUnder(b, { front: steer + 1.15, steer, drive, radius: wheelRadius, outer: 1.12, height: 1.0, size: 0.85, battery: [frame.room[0] + 0.45, 0.5, 0.9] });
  b.anchor('tyres-1', [steer, 0.95, 1.12]).anchor('tyres-2', [drive[0]!, 1.0, 1.14]).anchor('body', [steer + 0.1, cab.waist[1] - 0.12, 1.12]);
}
