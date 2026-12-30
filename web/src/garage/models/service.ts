import type { Plate } from '../../plates/plate';
import { fittedOn } from '../catalogue/rules';
import type { Vehicle } from '../catalogue/vehicles';
import { onSprings, setArea } from './area';
import { addBozenaCab } from './bozena';
import type { Cab, Job } from './cab';
import { addModernCab } from './cabs';
import { addChassis, addExhaust, addRearEnd, type Frame, wheelRadius } from './chassis';
import { addExtras } from './extras';
import { Kit, type Look, type Point, type Vec } from './kit';
import { bright, chrome, dark, iron, orange, plastic, red, steel, white } from './looks';
import { addUnder } from './under';

/** Who comes to help: a service truck of the player, one of another company, or one of the two that anybody can call. */
export type ServiceKind = 'own' | 'neighbour' | 'quick' | 'cheap';

/** A service truck as one sees it. Nobody can buy one, so it is not in the catalogue. */
export interface ServiceLook {
  kind: ServiceKind;
  /** The colours of the company. Those who anybody can call have their own. */
  colours?: readonly [main: string, second: string];
  /** Its number plate. */
  plate?: Plate;
  /** Such as "Helper", on the plate below the windscreen. */
  name?: string;
  /** The name of the company, on both sides. */
  sign?: string;
  dirt?: number;
}

const hired = { quick: { main: '#f2f5f6', second: '#f0801c', rims: '#c3c9cd' }, cheap: { main: '#7f9a86', second: '#e3d9bf', rims: '#b8a06a' } } as const;

/** What the garage knows about such a truck: its cab, its colours and its lamps. */
export function wornBy({ kind, colours, name, dirt, plate }: ServiceLook): Vehicle {
  if (kind === 'cheap') return { model: 'bozena', ...(plate && { plate }), paint: hired.cheap, dirt: dirt ?? 0.6, condition: { body: 52 }, parts: { beacons: 'beacons-twin', exhaust: 'exhaust-low', visor: null, scheme: 'scheme-roof' } };
  const paint = kind === 'quick' || !colours ? hired.quick : { main: colours[0], second: colours[1], rims: '#c3c9cd' };
  return { model: 'city', paint, dirt: dirt ?? 0.15, ...(name && { name }), ...(plate && { plate }), parts: { beacons: 'beacons-bar', ...(name && { plate: 'plate-front' }), sidelamps: 'lamps-marker', scheme: 'scheme-twotone' } };
}

/** The middle of the cab floor is over the front axle. The origin is between both axles, as for all trucks with a body of their own. */
const frame: Frame = { front: 2.9, rear: -3.3, steer: 2.0, drive: [-1.7], room: [-0.96, 1.05], outer: 1.12 };
export const serviceAxles = { drive: frame.drive[0]!, steer: frame.steer };
/** Where its beacons are, for a view in which they flash. */
export const serviceBeacons: Record<'modern' | 'old', readonly Vec[]> = {
  modern: [[1.95, 2.86, 0.52], [1.95, 2.86, -0.52], [-0.52, 2.72, 1.02], [-0.52, 2.72, -1.02]],
  old: [[1.7, 3.12, 0.62], [1.7, 3.12, -0.62]],
};
export const isOld = ({ kind }: Pick<ServiceLook, 'kind'>) => kind === 'cheap';

/** Builds a service truck of about 7 metres. `isSmall` leaves out everything that nobody sees from far away. */
export function buildService(look: ServiceLook, isSmall = false): Kit {
  const b = new Kit(isSmall);
  const vehicle = wornBy(look);
  const fitted = fittedOn(vehicle);
  b.coats[0] = { ...(vehicle.paint as { main: string; second: string; rims: string }), scheme: isOld(look) ? 'roof' : 'twotone', area: [0, 0, 1, 1] };
  const job: Job = { b, vehicle, fitted, damage: isOld(look) ? 1 : 0, isAlone: true };
  b.part('body', () => {
    addChassis(job, frame, false);
    let cab!: Cab;
    onSprings(job, () => {
      b.place([frame.steer, 0, 0], {}, () => {
        cab = isOld(look) ? addBozenaCab(job) : addModernCab(job, 'passero');
        addExtras(job, cab);
      });
      const { back } = cab.shell.at(cab.floor);
      setArea(b, [frame.steer + back, frame.steer + 1.2], cab.waist);
      if (isOld(look)) addOldBed(b, frame.steer + back - 0.08);
      else addWorkshop(b, frame.steer + back - 0.1, look);
      addExhaust(job, frame.steer + back, 2.4, frame.room);
    });
    // On a new one, the lift is in the middle, so the plate hangs below the lamps on the left.
    if (isOld(look)) addRearEnd(job, frame, true);
    else {
      addRearEnd(job, frame, true, [frame.rear - 0.053, 0.55, 0.66]);
      for (const z of [0.5, 0.82]) b.box([0.012, 0.262, 0.04], [frame.rear - 0.045, 0.49, z], iron, steel);
    }
    addUnder(b, { front: frame.steer + 1.15, steer: frame.steer, drive: frame.drive, radius: wheelRadius, outer: 1.12, height: 1.0, size: 0.85, battery: [-0.5, 0.5, 0.9] });
  });
  b.paintFaces();
  return b;
}

const shutter: Look = { gloss: 0.5, metal: 0.45, rust: 0.2 };
const wood: Look = { gloss: 0.12, dirt: 1 };
const rubber: Look = { gloss: 0.15 };

/** Red and white stripes across, in the plane of the rear end. */
function addStripes(b: Kit, x: number, [low, high]: Point, half: number): void {
  const count = 10;
  const wide = (half * 2) / count;
  const lean = (high - low) * 0.8;
  for (let i = -1; i < count; i++) {
    // They lean to both sides from the middle, and end at the edges of the plate.
    for (const side of [1, -1]) {
      const [from, to] = [i * wide * 0.5, (i + 1) * wide * 0.5];
      if (from < 0) continue;
      const at = (z: number, y: number): Vec => [x, y, side * Math.min(half, z)];
      const quad: [Vec, Vec, Vec, Vec] = [at(from, low), at(to, low), at(to + lean, high), at(from + lean, high)];
      b.faces([side > 0 ? [quad[1], quad[0], quad[3], quad[2]] : quad].map((q) => [q[1], q[0], q[3], q[2]] as [Vec, Vec, Vec, Vec]), i % 2 ? '#f4f6f7' : red, { gloss: 0.6, glow: i % 2 ? '#f4f6f7' : red, glowPower: 0.08 });
    }
  }
}

function addCones(b: Kit, [x, y, z]: Vec, count: number): void {
  for (let i = 0; i < count; i++) {
    const up = y + i * 0.13;
    b.box([0.36, 0.04, 0.36], [x, up, z], '#23282d', rubber);
    if (i < count - 1 && b.isSmall) continue;
    b.rod(0.14, 0.5, [x, up + 0.28, z], 'y', '#f0641c', { gloss: 0.35 }, 10, 0.035);
    b.rod(0.103, 0.11, [x, up + 0.33, z], 'y', '#f4f6f7', { gloss: 0.6 }, 10, 0.08);
  }
}

/** A lamp that shines on the work behind the truck. */
function addWorkLamp(b: Kit, [x, y, z]: Vec): void {
  b.box([0.05, 0.14, 0.05], [x + 0.06, y - 0.14, z], dark, plastic);
  b.block([0.1, 0.17, 0.26], [x + 0.05, y, z], dark, plastic, 0.02);
  b.box([0.02, 0.12, 0.21], [x - 0.008, y + 0.025, z], '#f6fafc', white);
  b.lamp([x - 0.1, y + 0.08, z], 0.8, '#eaf3ff');
}

/** A tyre that lies on the ground, or on something else. */
const addTyre = (b: Kit, [x, y, z]: Vec, axis: 'x' | 'y' | 'z', rim = '#8d979f') => {
  b.rod(0.44, 0.22, [x, y, z], axis, '#17191b', rubber, 18);
  b.rod(0.25, 0.235, [x, y, z], axis, rim, steel, 12);
};

/** The body of the modern one: lockers with shutters, a boom with a winch, and a lift behind. `front` is where it begins behind the cab. */
function addWorkshop(b: Kit, front: number, { sign, kind }: ServiceLook): void {
  const [paint, look] = b.paint();
  const second = b.coat.second;
  const [floor, roof, half, rear] = [1.06, 2.5, 1.16, -3.28];
  const back = -0.56; // of the lockers
  const middle = (front + back) / 2;
  const long = front - back;
  b.box([front - rear, 0.12, 1.1], [(front + rear) / 2, 0.9, 0], iron, steel);
  // Lockers over the whole width
  b.block([long, roof - floor, half * 2], [middle, floor, 0], paint, look, 0.05);
  b.block([long + 0.04, 0.07, half * 2 + 0.05], [middle, roof - 0.02, 0], '#dfe4e8', { gloss: 0.4 }, 0.03);
  b.mirrored(() => {
    for (const i of [0, 1]) {
      const [wide, x] = [(long - 0.3) / 2, front - 0.1 - (long - 0.3) / 4 - i * ((long - 0.3) / 2 + 0.1)];
      b.box([wide, 0.93, 0.03], [x, floor + 0.1, half - 0.004], '#2b3138', plastic);
      b.box([wide - 0.07, 0.86, 0.03], [x, floor + 0.135, half + 0.008], '#c9d0d6', shutter);
      b.fine(() => {
        for (let k = 1; k < 9; k++) b.box([wide - 0.07, 0.012, 0.008], [x, floor + 0.135 + k * 0.095, half + 0.024], '#939ca4', steel);
        b.box([wide * 0.55, 0.035, 0.03], [x, floor + 0.16, half + 0.034], bright, chrome);
      });
    }
    b.box([long - 0.06, 0.2, 0.02], [middle, floor + 1.12, half + 0.002], second, { gloss: 0.65 });
    const text = sign || (kind === 'quick' ? 'SERVICE 24' : 'SERVICE');
    b.picture({ kind: 'text', text, style: 'bare', colours: ['', inkOn(second)] }, [long - 0.16, 0.18], [middle, floor + 1.22, half + 0.016], [1, 0, 0], [0, 1, 0]);
  });
  // A rail around the roof, with a ladder and a broom in it
  b.mirrored(() => b.pipe([[front - 0.1, roof + 0.05, half - 0.1], [front - 0.1, roof + 0.2, half - 0.1], [back + 0.12, roof + 0.2, half - 0.1], [back + 0.12, roof + 0.05, half - 0.1]], 0.02, bright, chrome, 6));
  b.fine(() => {
    for (const z of [0.18, 0.56]) b.box([1.85, 0.06, 0.04], [middle, roof + 0.045, z], '#c9d0d6', shutter);
    for (let i = 0; i < 7; i++) b.box([0.035, 0.03, 0.38], [middle - 0.8 + i * 0.265, roof + 0.06, 0.37], '#c9d0d6', shutter);
  });
  // The bed: low sides with the second colour, and a floor of steel
  const bed = back - rear;
  const at = (back + rear) / 2;
  b.box([bed - 0.03, 0.06, half * 2 - 0.12], [at, floor + 0.02, 0], '#6d7780', { gloss: 0.3, metal: 0.3, rust: 0.6 });
  b.mirrored(() => {
    b.block([bed, 0.34, 0.09], [at, floor, half - 0.045], paint, look, 0.025);
    b.box([bed - 0.1, 0.09, 0.012], [at, floor + 0.12, half + 0.002], second, { gloss: 0.65 });
    b.box([0.09, 0.3, 0.014], [rear + 0.12, floor + 0.02, half + 0.004], orange, { gloss: 0.8, glow: '#ff8a14', glowPower: 0.3 });
  });
  b.block([0.09, 0.4, half * 2 - 0.036], [rear + 0.02, floor - 0.02, 0], dark, plastic, 0.02);
  addStripes(b, rear - 0.028, [floor + 0.01, floor + 0.35], half - 0.03);
  addBoom(b, back, floor, second);
  addLift(b, rear);
  // What one needs again and again lies on the bed.
  addCones(b, [-0.95, floor + 0.08, 0.78], 4);
  addTyre(b, [-1.62, floor + 0.2, 0.62], 'y');
  b.fine(() => {
    b.block([0.6, 0.26, 0.3], [-1.05, floor + 0.08, -0.84], '#c8281f', { gloss: 0.5 }, 0.03);
    b.box([0.3, 0.03, 0.04], [-1.05, floor + 0.35, -0.84], dark, plastic);
    b.rod(0.075, 0.42, [-1.62, floor + 0.3, -0.9], 'y', '#c8281f', { gloss: 0.6 }, 10);
    b.rod(0.03, 0.08, [-1.62, floor + 0.54, -0.9], 'y', dark, plastic, 6);
    b.block([0.34, 0.4, 0.16], [-2.05, floor + 0.08, -0.88], '#3d6b4a', { gloss: 0.4 }, 0.03);
    b.block([0.5, 0.2, 0.34], [-2.5, floor + 0.08, 0.78], '#2f3943', plastic, 0.03);
  });
  b.mirrored(() => {
    addWorkLamp(b, [back - 0.04, roof - 0.24, 0.78]);
    b.rod(0.07, 0.04, [back + 0.05, roof + 0.07, 1.02], 'y', dark, plastic, 10);
    b.rod(0.06, 0.13, [back + 0.05, roof + 0.15, 1.02], 'y', orange, { gloss: 1, glow: '#ff8a14', glowPower: 0.7 }, 12, 0.05);
    b.lamp([back + 0.05, roof + 0.18, 1.02], 0.7, '#ff8a14');
  });
  b.shine([rear - 2, 0], [4.4, 3.6], '#e4eeff', 0.25);
}

/** Dark letters on a light ground, and the other way round. */
function inkOn(colour: string): string {
  const [r, g, bl] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)) as [number, number, number];
  return r * 0.3 + g * 0.59 + bl * 0.11 > 150 ? '#1f2a36' : '#ffffff';
}

/** The boom with its winch, a rope and a hook. */
function addBoom(b: Kit, back: number, floor: number, colour: string): void {
  const [foot, tip]: [Vec, Vec] = [[back - 0.42, floor + 0.3, 0], [-3.2, 2.78, 0]];
  const paint: Look = { gloss: 0.6, rust: 0.5 };
  b.block([0.66, 0.34, 0.66], [back - 0.42, floor + 0.06, 0], dark, steel, 0.04);
  b.mirrored(() => b.profile([[foot[0] - 0.24, floor + 0.36], [foot[0] + 0.24, floor + 0.36], [foot[0] + 0.1, floor + 0.86], [foot[0] - 0.12, floor + 0.86]], 0.04, dark, steel, 0, 0.17));
  b.bar([foot[0], floor + 0.72, 0], tip, 0.2, colour, paint, 0.24);
  // The inner part, which comes out when it has to reach further
  b.bar([-2.3, 2.41, 0], [-3.42, 2.905, 0], 0.13, '#cfd6dc', shutter, 0.15);
  b.mirrored(() => {
    b.bar([foot[0] - 0.3, floor + 0.2, 0.17], [-1.95, 2.0, 0.17], 0.09, dark, steel);
    b.rod(0.03, 0.1, [-1.95, 2.02, 0.13], 'z', bright, chrome, 8);
  });
  b.pipe([[-1.55, 1.68, 0.17], [-2.02, 2.06, 0.17]], 0.03, bright, chrome, 8);
  b.pipe([[-1.55, 1.68, -0.17], [-2.02, 2.06, -0.17]], 0.03, bright, chrome, 8);
  // Winch, rope and hook
  b.rod(0.13, 0.42, [foot[0] + 0.12, floor + 1.0, 0], 'z', '#59626b', steel, 12);
  b.fine(() => { for (const z of [0.22, -0.22]) b.rod(0.18, 0.03, [foot[0] + 0.12, floor + 1.0, z], 'z', dark, steel, 14); });
  b.pipe([[foot[0] + 0.1, floor + 1.13, 0], [-3.42, 3.0, 0]], 0.012, '#3a4149', steel, 4);
  b.rod(0.1, 0.1, [-3.43, 2.92, 0], 'z', '#8d979f', steel, 14);
  b.pipe([[-3.54, 2.92, 0], [-3.54, 1.92, 0]], 0.014, '#3a4149', steel, 4);
  b.block([0.12, 0.2, 0.09], [-3.54, 1.76, 0], '#f0b323', paint, 0.02);
  b.pipe([[-3.54, 1.78, 0], [-3.54, 1.66, 0], [-3.6, 1.58, 0], [-3.68, 1.62, 0], [-3.69, 1.7, 0]], 0.022, '#59626b', steel, 6);
}

/** The lift that takes the front axle of a broken truck. On the road, it is folded up behind the rear end. */
function addLift(b: Kit, rear: number): void {
  b.box([0.34, 0.3, 0.5], [rear - 0.12, 0.52, 0], dark, steel);
  b.bar([rear - 0.2, 0.62, 0], [rear - 0.42, 1.24, 0], 0.18, '#59626b', steel);
  b.bar([rear - 0.42, 1.2, 0.72], [rear - 0.42, 1.2, -0.72], 0.13, '#59626b', steel);
  b.mirrored(() => {
    b.box([0.16, 0.3, 0.12], [rear - 0.42, 1.06, 0.68], '#f0b323', { gloss: 0.5, rust: 0.6 });
    b.rod(0.05, 0.2, [rear - 0.42, 1.42, 0.68], 'y', '#8d979f', steel, 8);
  });
}

/** The bed of the old one: boards of wood, and a tripod of steel with a chain. */
function addOldBed(b: Kit, front: number): void {
  const [floor, half, rear] = [1.08, 1.14, -3.3];
  const long = front - rear;
  const at = (front + rear) / 2;
  b.box([long, 0.14, 1.0], [at, 0.9, 0], iron, steel);
  b.box([long - 0.03, 0.07, half * 2 - 0.01], [at, floor - 0.004, 0], '#7a5c3c', wood);
  b.fine(() => { for (let i = 1; i < 9; i++) b.box([long - 0.12, 0.012, 0.014], [at, floor + 0.064, -half + (i * half * 2) / 9], '#3f2f20', wood); });
  b.mirrored(() => {
    for (const [i, colour] of ['#8c6b48', '#94724d', '#83633f'].entries()) b.box([long, 0.13, 0.045], [at, floor + 0.08 + i * 0.145, half - 0.02], colour, wood);
    for (const x of [front - 0.1, at + 0.75, at - 0.75, rear + 0.1]) b.box([0.06, 0.54, 0.07], [x, floor - 0.02, half + 0.012], iron, steel);
    b.box([0.02, 0.1, 0.1], [rear - 0.045, floor + 0.2, half - 0.16], red, { gloss: 0.9 });
  });
  // The rear board has lost its colour, but not its stripes.
  b.box([0.05, 0.44, half * 2 - 0.04], [rear, floor + 0.09, 0], '#e9e3d2', { gloss: 0.3, rust: 0.6 });
  addStripes(b, rear - 0.028, [floor + 0.1, floor + 0.48], half - 0.06);
  // A frame behind the cab, so that nothing slides into it
  b.mirrored(() => b.box([0.07, 1.25, 0.07], [front - 0.06, floor, half - 0.1], iron, steel));
  for (const y of [0.62, 1.2]) b.box([0.06, 0.06, half * 2 - 0.2], [front - 0.06, floor + y, 0], iron, steel);
  const [top, crane]: [Vec, Look] = [[-3.0, 3.02, 0], { gloss: 0.4, rust: 1 }];
  b.mirrored(() => {
    b.bar([-1.75, floor + 0.05, 0.72], top, 0.11, '#d9791f', crane);
    b.bar([0.25, floor + 0.05, 0.5], [-2.9, 2.98, 0.02], 0.07, '#d9791f', crane);
  });
  b.bar([-1.92, 1.42, 0.6], [-1.92, 1.42, -0.6], 0.08, '#d9791f', crane);
  b.rod(0.12, 0.5, [-1.35, 1.42, 0], 'z', '#59626b', steel, 10);
  b.box([0.5, 0.3, 0.6], [-1.35, floor + 0.04, 0], '#4a525a', steel);
  b.pipe([[-1.36, 1.54, 0], [-3.0, 2.98, 0], [-3.08, 2.9, 0], [-3.08, 1.86, 0]], 0.016, '#59626b', steel, 5);
  b.rod(0.09, 0.09, [-3.0, 2.99, 0], 'z', '#8d979f', steel, 12);
  b.pipe([[-3.08, 1.9, 0], [-3.08, 1.72, 0], [-3.15, 1.64, 0], [-3.23, 1.7, 0]], 0.028, '#59626b', steel, 6);
  // Everything that could be useful one day
  b.block([0.95, 0.42, 0.5], [0.35, floor + 0.04, 0.72], '#b5563c', { gloss: 0.4, rust: 1 }, 0.03);
  b.box([0.2, 0.05, 0.06], [0.35, floor + 0.45, 0.72], iron, steel);
  addTyre(b, [-0.55, floor + 0.15, -0.6], 'y', '#b8a06a');
  addTyre(b, [-0.6, floor + 0.36, -0.55], 'y', '#8d979f');
  b.rod(0.24, 0.72, [0.45, floor + 0.4, -0.72], 'y', '#3d78b8', { gloss: 0.35, rust: 1 }, 14);
  addCones(b, [-2.5, floor + 0.045, 0.72], 3);
  b.fine(() => {
    b.block([0.34, 0.4, 0.16], [-2.4, floor + 0.04, -0.85], '#3d6b4a', { gloss: 0.3, rust: 1 }, 0.03);
    b.bar([-0.1, floor + 0.12, 0.98], [-2.1, floor + 0.12, 0.98], 0.05, '#a67d4e', wood);
  });
  b.picture({ kind: 'text', text: 'REPAIRS', style: 'bare', colours: ['', '#f1ead6'] }, [1.7, 0.3], [at, floor + 0.29, half + 0.006], [1, 0, 0], [0, 1, 0]);
  b.onLeft(() => b.picture({ kind: 'text', text: 'REPAIRS', style: 'bare', colours: ['', '#f1ead6'] }, [1.7, 0.3], [at, floor + 0.29, half + 0.006], [1, 0, 0], [0, 1, 0]));
  addWorkLamp(b, [front - 0.14, floor + 1.3, -0.7]);
  b.shine([rear - 2, 0], [4, 3.4], '#ffe2ae', 0.2);
}
