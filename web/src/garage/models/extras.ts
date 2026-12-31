import { modelOf, type VehicleId } from '../catalogue/vehicles';
import type { Cab, Job } from './cab';
import { addDog as addColleague } from './dog';
import { addFlags } from './flags';
import { arc, type Kit, type Look, type Point, turnOver, type Vec } from './kit';
import { bright, chrome, cloth, dark, iron, lens, orange, plastic, steel, white } from './looks';
import type { Ring } from './shell';
import { Shell } from './shell';

/** Everything on and in a cab that a player can choose. The front axle is at X = 0. */
export function addExtras(job: Job, cab: Cab): void {
  addRoof(job, cab);
  addLightbar(job, cab);
  addFrontLamps(job, cab);
  addSideLamps(job, cab);
  addBeacons(job, cab);
  addHorns(job, cab);
  addVisor(job, cab);
  addMirrors(job, cab);
  addBullbar(job, cab);
  addStickers(job, cab);
  addPlate(job, cab);
  addCurtains(job, cab);
  addMascot(job, cab);
  addFlags(job, cab);
  addColleague(job, cab);
}

function addRoof({ b, fitted, vehicle }: Job, { shell, roof }: Cab): void {
  const [paint, look] = b.paint();
  if (fitted.roof === 'roof-wing') {
    const { y, back, half } = roof;
    b.mirrored(() => b.profile([[back + 0.32, y - 0.03], [back + 0.05, y - 0.03], [back - 0.02, y + 0.14], [back + 0.12, y + 0.14]], 0.05, dark, plastic, 0, half * 0.72));
    b.profile([[back + 0.26, y + 0.09], [back + 0.24, y + 0.14], [back - 0.1, y + 0.25], [back - 0.14, y + 0.21]], half * 1.9, paint, look, 0.015);
  }
  if (fitted.roof === 'roof-fairing') {
    const { front, half } = roof;
    const back = shell.at(roof.y - 0.2).back - 0.005;
    const top = spoilerTop(vehicle.model);
    const ring = (t: number): Ring => ({ y: roof.y - 0.12 + (top - roof.y + 0.12) * t, front: front - 0.12 - (front - back - 0.5) * t ** 1.3, back, half: half + 0.08 - 0.1 * t, round: [0.3, 0.28] });
    new Shell([ring(0), ring(0.25), ring(0.55), ring(0.85), { ...ring(1), half: half - 0.14 }]).build(b, (_, column) => (column === 'back' ? [dark, plastic] : [paint, look]), { top: [paint, look] });
  }
}

/** A spoiler ends a little above the trailer or the box behind the cab. */
const spoilerTop = (model: VehicleId) => (model === 'city' ? 3.42 : 3.92);

/** The roof as accessories need it, with the spoiler on it. */
const deck = ({ fitted }: Job, { roof }: Cab) => (fitted.roof === 'roof-fairing' ? { ...roof, back: roof.front - 0.2 } : roof);

function addLightbar({ b, fitted }: Job, { roof: { y, front, half } }: Cab): void {
  if (fitted.lightbar === 'lightbar-round') {
    const [x, high] = [front - 0.02, y + 0.155];
    b.pipe([[x, y - 0.1, half * 0.9], [x, y + 0.03, half * 0.84], [x, y + 0.03, -half * 0.84], [x, y - 0.1, -half * 0.9]], 0.032, bright, chrome, 8);
    for (const part of [-0.72, -0.24, 0.24, 0.72]) {
      const z = part * half;
      b.rod(0.08, 0.11, [x, high, z], 'x', bright, chrome, 14, 0.112);
      b.rod(0.097, 0.02, [x + 0.058, high, z], 'x', '#f4f9fc', white, 14);
      b.lamp([x + 0.16, high, z], 0.75, '#ffe9bf');
    }
    b.shine([front + 5, 0], [8, 6], '#ffe2ae', 0.3);
  }
  if (fitted.lightbar === 'lightbar-led') {
    b.block([0.12, 0.12, half * 1.7], [front, y + 0.04, 0], '#14181c', { gloss: 0.6 }, 0.03);
    b.box([0.02, 0.06, half * 1.6], [front + 0.062, y + 0.07, 0], '#f4f9fc', white);
    b.mirrored(() => b.box([0.06, 0.12, 0.05], [front - 0.02, y - 0.05, half * 0.7], dark, plastic));
    for (const z of [-0.6, -0.2, 0.2, 0.6]) b.lamp([front + 0.14, y + 0.1, z * half], 0.6, '#e8f2ff');
    b.shine([front + 5, 0], [8, 6], '#e4eeff', 0.35);
  }
}

function addFrontLamps({ b, fitted }: Job, { bumper: { x, low, high } }: Cab): void {
  const { bullbar, frontlamps } = fitted;
  if (frontlamps === 'lamps-fog') {
    b.mirrored(() => {
      b.rod(0.085, 0.07, [x + 0.01, low + 0.13, 0.62], 'x', '#1b2026', plastic, 12);
      b.rod(0.068, 0.02, [x + 0.05, low + 0.13, 0.62], 'x', '#ffd968', { ...lens, glow: '#ffc93c' }, 12);
      b.lamp([x + 0.12, low + 0.13, 0.62], 0.55, '#ffcf4a');
    });
  }
  if (frontlamps === 'lamps-long') {
    // On a bar they stand on its pipe, otherwise on the bumper.
    const at: Point = bullbar === 'bullbar-full' ? [x + 0.2, high + 0.13] : [x + 0.06, high + 0.13];
    b.mirrored(() => {
      b.rod(0.025, 0.12, [at[0] - 0.03, at[1] - 0.12, 0.36], 'y', dark, steel, 6);
      b.rod(0.085, 0.11, [at[0] - 0.02, at[1], 0.36], 'x', bright, chrome, 16, 0.115);
      b.rod(0.1, 0.02, [at[0] + 0.04, at[1], 0.36], 'x', '#f4f9fc', white, 16);
      b.lamp([at[0] + 0.14, at[1], 0.36], 0.85, '#ffe9bf');
    });
    b.shine([x + 4.5, 0], [8, 4], '#ffe2ae', 0.3);
  }
}

function addSideLamps({ b, fitted }: Job, { shell, sill, waist: [low] }: Cab): void {
  if (fitted.sidelamps !== 'lamps-marker') return;
  const { back, front } = shell.at(low);
  b.mirrored(() => {
    for (let i = 0; i < 4; i++) {
      const x = back + 0.12 + ((front - back - 0.5) * i) / 3;
      b.box([0.1, 0.05, 0.025], shell.side(x, Math.max(sill, low) + 0.02, 0.01), orange, { ...lens, glow: '#ff9a2a' });
      b.lamp(shell.side(x, low + 0.05, 0.08), 0.32, '#ff8a14');
    }
  });
}

function addBeacons(job: Job, cab: Cab): void {
  const { b, fitted, vehicle } = job;
  if (!fitted.beacons) return;
  const { half, back, front } = cab.roof;
  const isFairing = fitted.roof === 'roof-fairing';
  // On a van they stand in front, where a roof rack leaves room for them.
  const isVan = modelOf(vehicle.model).kind === 'van';
  const x = isFairing ? cab.shell.at(cab.roof.y - 0.2).back + 0.22 : isVan ? front - 0.24 : back + (front - back) * 0.3;
  const y = isFairing ? spoilerTop(vehicle.model) - 0.02 : cab.roof.y;
  if (fitted.beacons === 'beacons-twin') {
    b.mirrored(() => {
      const z = half * (isFairing ? 0.6 : 0.78);
      b.rod(0.078, 0.05, [x, y + 0.02, z], 'y', '#1b2026', plastic, 12);
      b.rod(0.068, 0.15, [x, y + 0.11, z], 'y', orange, { ...lens, glow: '#ff8a14' }, 12, 0.056);
      b.lamp([x, y + 0.14, z], 0.95, '#ff8a14');
    });
  } else {
    b.block([0.26, 0.06, half * 1.45], [x, y, 0], '#1b2026', plastic, 0.02);
    b.block([0.24, 0.13, half * 1.4], [x, y + 0.05, 0], orange, { ...lens, glow: '#ff8a14' }, 0.05);
    b.box([0.25, 0.145, 0.18], [x, y + 0.045, 0], '#e9edf0', { gloss: 0.5 });
    b.mirrored(() => b.lamp([x, y + 0.12, half * 0.45], 1.1, '#ff8a14'));
  }
}

function addHorns(job: Job, cab: Cab): void {
  const { b, fitted } = job;
  const { y, front, half } = deck(job, cab);
  // Round lamps would hide them, so then they stand above the lamps, but never higher than 4 m.
  const foot = fitted.lightbar === 'lightbar-round' ? Math.max(y, Math.min(y + 0.25, 3.82)) : y;
  const isTrain = fitted.horns === 'horns-train';
  const trumpet = (x: number, z: number, all: number, wide: number) => {
    const high = foot + 0.09;
    const long = all / 1.28; // the bell reaches out in front of `x`
    b.rod(wide * 0.3, long, [x - long / 2, high, z], 'x', bright, chrome, 10, wide * 0.42);
    b.rod(wide * 0.42, long * 0.28, [x + long * 0.13, high, z], 'x', bright, chrome, 12, wide);
    b.rod(wide * 0.8, 0.012, [x + long * 0.27, high, z], 'x', '#2a3037', steel, 10);
    for (const at of foot === y ? [0.2, 0.8] : isTrain ? [0.5] : []) b.box([0.03, high - foot, 0.03], [x - long * at, foot, z], dark, plastic);
  };
  const x = front - (fitted.lightbar ? 0.22 : 0.12);
  if (foot > y && fitted.horns) {
    if (isTrain) b.box([0.05, 0.03, half * 1.1], [x - 0.16, foot - 0.015, 0], iron, steel);
    b.mirrored(() => b.box([0.05, foot - y + (isTrain ? 0.06 : 0.15), 0.05], [x - 0.16, y - 0.06, half * (isTrain ? 0.46 : 0.36)], iron, steel));
  }
  if (fitted.horns === 'horns-twin') b.mirrored(() => trumpet(x, half * 0.36, 0.45, 0.07));
  if (isTrain) {
    [0.3, 0.37, 0.45, 0.4, 0.33].forEach((long, i) => trumpet(x - Math.abs(i - 2) * 0.03, (i - 2) * 0.19, long, 0.065));
    if (foot === y) b.box([0.1, 0.04, 0.86], [x - 0.19, y + 0.014, 0], iron, steel);
  }
}

function addVisor({ b, fitted }: Job, { shell, windscreen: { high } }: Cab): void {
  const looks = {
    'visor-dark': ['#12161a', { gloss: 0.9 }, 0.26], 'visor-chrome': [bright, chrome, 0.24], 'visor-painted': [b.coat.second, { gloss: 0.75, rust: 0.4 }, 0.34],
  } as const satisfies Record<string, [string, Look, number]>;
  const [colour, look, long] = looks[fitted.visor as keyof typeof looks] ?? [];
  if (!colour || !look || !long) return;
  // It follows the round corners of the windscreen.
  const { front, half, round } = shell.at(high);
  const [root, tip] = [high + 0.04, high - 0.08];
  const points = (out: number, y: number): Vec[] => {
    const side = arc([0, 0], 1, 55, 0, b.isSmall ? 1 : 3).map(([c, s]): Vec => [front - round[0] + (round[0] + out) * c, y - (1 - c) * 0.02, half - round[1] + (round[1] + out * 0.6) * s]);
    return [...side, ...side.toReversed().map(([x, h, z]): Vec => [x, h, -z])];
  };
  const [near, far] = [points(0.0, root), points(long, tip)];
  const quads = near.slice(1).map((_, i): [Vec, Vec, Vec, Vec] => [far[i]!, far[i + 1]!, near[i + 1]!, near[i]!]);
  b.faces(quads, colour, look);
  b.faces(quads.map((q) => turnOver(q).map(([x, y, z]) => [x, y - 0.025, z]) as [Vec, Vec, Vec, Vec]), colour, { ...look, gloss: 0.3 });
  const edge = far.slice(1).map((_, i): [Vec, Vec, Vec, Vec] => {
    const down = ([x, y, z]: Vec): Vec => [x, y - 0.025, z];
    return [down(far[i]!), down(far[i + 1]!), far[i + 1]!, far[i]!];
  });
  b.faces(edge, colour, look);
  // The two short ends
  b.mirrored(() => b.faces([[[near[0]![0], root - 0.025, near[0]![2]], [far[0]![0], far[0]![1] - 0.025, far[0]![2]], far[0]!, near[0]!]], colour, look));
}

function addMirrors({ b, vehicle, fitted, damage }: Job, { shell, windscreen: { low, high }, window }: Cab): void {
  if (!fitted.mirrors) return; // in a truck from a barn, nobody needs them yet
  const y = high - 0.1;
  const isLow = low < 1.5 || modelOf(vehicle.model).isOld; // on a van, and on trucks from long ago, they stand on the doors
  const { half } = shell.at(y);
  const x = window.front + (isLow ? 0.02 : 0.12);
  if (fitted.mirrors === 'mirrors-cameras') {
    const { front, round } = shell.at(high);
    const x = Math.min(window.front + 0.12, front - round[0]);
    return void b.mirrored(() => {
      b.profile([[x - 0.06, high + 0.02], [x + 0.08, high + 0.02], [x + 0.05, high + 0.1], [x - 0.08, high + 0.1]], 0.5, '#171c21', { gloss: 0.6 }, 0.02, half + 0.2);
      b.box([0.02, 0.05, 0.06], [x - 0.08, high + 0.03, half + 0.38], '#3f6f9a', lens);
    });
  }
  const [colour, look]: [string, Look] = fitted.mirrors === 'mirrors-chrome' ? [bright, chrome] : [dark, { gloss: 0.5, dirt: 0.8 }];
  let isRight = true;
  b.mirrored(() => {
    const isHanging = damage > 1 && !isRight;
    isRight = false;
    if (isLow) {
      b.pipe([[x, low + 0.12, half - 0.02], [x + 0.06, low + 0.2, half + 0.17]], 0.022, colour, look, 6);
      b.place([x + 0.06, low + 0.18, half + 0.24], { x: isHanging ? 24 : 0 }, () => {
        const glass: Look = { gloss: 1, metal: 0.6, dirt: 0.5 };
        if (fitted.mirrors === 'mirrors-chrome') {
          b.rod(0.115, 0.05, [0, 0.13, 0], 'x', colour, look, 16, 0.08);
          b.rod(0.1, 0.01, [-0.028, 0.13, 0], 'x', '#b9d3e6', glass, 16);
        } else {
          b.block([0.09, 0.3, 0.2], [0, 0, 0], colour, look, 0.035);
          b.box([0.01, 0.23, 0.14], [-0.047, 0.035, 0], '#b9d3e6', glass);
        }
      });
      return;
    }
    b.pipe([[x, y + 0.06, half - 0.02], [x + 0.08, y + 0.08, half + 0.2], [x + 0.08, y - 0.62, half + 0.2], [x, y - 0.66, half + 0.05]], 0.02, colour, look, 6);
    b.place([x + 0.08, y - 0.5, half + 0.22], { x: isHanging ? 20 : 0 }, () => {
      b.block([0.13, 0.55, 0.25], [0, 0, 0], colour, look, 0.045);
      b.box([0.01, 0.42, 0.18], [-0.067, 0.065, 0], '#b9d3e6', { gloss: 1, metal: 0.6, dirt: 0.5 });
    });
  });
}

function addBullbar({ b, fitted }: Job, { bumper: { x, low, high, half }, plate }: Cab): void {
  if (fitted.bullbar === 'bullbar-low') {
    const out = x + 0.13;
    const y = low + 0.12;
    b.pipe([[x - 0.3, y, half + 0.05], [out - 0.12, y, half - 0.12], [out, y, half - 0.4], [out, y, 0.4 - half], [out - 0.12, y, 0.12 - half], [x - 0.3, y, -half - 0.05]], 0.045, bright, chrome, 10);
    b.mirrored(() => b.bar([x - 0.05, y, 0.45], [out, y, 0.45], 0.05, dark, steel));
  }
  if (fitted.bullbar === 'bullbar-full') {
    const out = x + 0.15;
    const top = Math.min(high + 0.72, plate.y - 0.1);
    const wide = half * 0.62;
    b.pipe([[out, low + 0.02, wide], [out, top - 0.12, wide], [out, top, wide - 0.12], [out, top, 0.12 - wide], [out, top - 0.12, -wide], [out, low + 0.02, -wide]], 0.05, bright, chrome, 10);
    for (const y of [low + 0.1, high - 0.02]) b.pipe([[out, y, -wide], [out, y, wide]], 0.036, bright, chrome, 8);
    b.mirrored(() => {
      b.pipe([[out, high - 0.02, wide], [out - 0.06, high - 0.02, half - 0.06], [out - 0.3, high - 0.02, half + 0.08]], 0.036, bright, chrome, 8);
      b.pipe([[out, low + 0.1, wide * 0.4], [out, top, wide * 0.4]], 0.03, bright, chrome, 8);
      b.bar([x - 0.1, low + 0.16, wide * 0.7], [out, low + 0.16, wide * 0.7], 0.07, dark, steel);
    });
  }
}

function addStickers({ b, fitted, vehicle }: Job, { shell, door, window }: Cab): void {
  const back = fitted['sticker-back'];
  const { kind } = modelOf(vehicle.model);
  if (back && kind === 'tractor') {
    const y = window.high - 0.42;
    b.picture({ kind: 'sticker', id: back }, [0.62, 0.62], [shell.at(y).back - 0.012, y, 0.62], [0, 0, 1], [0, 1, 0]);
  }
  const id = fitted['sticker-door'];
  if (!id) return;
  if (kind === 'van') {
    // The wheels leave no room on the front doors, so it goes on the next one.
    const [x, y, size] = vehicle.model === 'flea' ? [-1.28, 0.7, 0.46] : [-1.7, 1.72, 0.62];
    const z = y < shell.rings[0]!.y ? shell.rings[0]!.half + 0.012 : shell.side(x, y, 0.014)[2];
    return void b.mirrored(() => b.picture({ kind: 'sticker', id }, [size, size], [x, y, z], [1, 0, 0], [0, 1, y > 1 ? shell.at(y + 0.5).half - shell.at(y - 0.5).half : 0]));
  }
  // Marker lamps run along below it.
  const more = fitted.sidelamps ? 0.08 : 0;
  const y = (window.low - 0.12 + door.low) / 2 + 0.02 + more;
  const x = (door.back + window.front) / 2 + 0.06;
  const size = Math.min(0.44, window.low - door.low - 0.1) - more * 1.4;
  const lean = shell.at(y + 0.1).half - shell.at(y - 0.1).half;
  b.mirrored(() => b.picture({ kind: 'sticker', id }, [size, size], shell.side(x, y, 0.012), [1, 0, 0], [0, 0.2, lean]));
}

function addPlate({ b, fitted, vehicle }: Job, { shell, plate, windscreen }: Cab): void {
  if (!fitted.plate) return;
  const text = vehicle.name || 'No name';
  if (fitted.plate === 'plate-window') {
    // It stands on the dashboard, right behind the glass and on the side of the passenger. The frame of the window and the wipers are below it.
    const [wide, high] = [Math.min(0.5, windscreen.half * 0.62), 0.11];
    const [y, z] = [windscreen.low + high / 2 + 0.085, windscreen.half * 0.06 + wide / 2];
    // The glass leans back and has round corners, so the upper corner on the outside is the narrowest place.
    const x = Math.min(shell.at(y).front - 0.05, shell.frontAt(y + high / 2 + 0.01, z + wide / 2 + 0.02) - 0.025);
    b.box([0.03, high + 0.02, wide + 0.03], [x - 0.02, y - high / 2 - 0.01, z], '#2a1a14', plastic);
    b.box([0.02, 0.1, wide * 0.5], [x - 0.022, y - high / 2 - 0.1, z], '#1b1f23', plastic); // its foot
    b.faces([[[x, y - high / 2, z + wide / 2], [x, y - high / 2, z - wide / 2], [x, y + high / 2, z - wide / 2], [x, y + high / 2, z + wide / 2]]], '#fff6d8', { gloss: 0.2, dirt: 0, glow: '#ffdf9a', glowPower: 0.5 });
    b.picture({ kind: 'text', text, style: 'lit' }, [wide, high], [x + 0.008, y, z], [0, 0, -1], [0, 1, 0]);
    return;
  }
  const { y } = plate;
  const [width, high] = [Math.min(0.52, plate.width), 0.12];
  const lean = shell.at(y + 0.05).front - shell.at(y - 0.05).front;
  // On a bonnet, it lies back, and its lower edge is further in front.
  const x = shell.at(y - high / 2).front;
  b.place([x + 0.035, y - high / 2 - 0.01, 0], { z: (Math.atan2(-lean, 0.1) * 180) / Math.PI }, () => {
    b.block([0.05, high + 0.02, width + 0.02], [0, 0, 0], '#26313d', { gloss: 0.6 }, 0.015);
    b.picture({ kind: 'text', text, style: 'plate' }, [width, high], [0.03, high / 2 + 0.01, 0], [0, 0, -1], [0, 1, 0]);
  });
}

function addCurtains({ b, fitted }: Job, { shell, window, windscreen }: Cab): void {
  if (!fitted.curtains || b.isSmall) return;
  const colours = { 'curtains-red': ['#8e1d22', '#a82a2c', '#e2b54a'], 'curtains-check': ['#d9584a', '#f3ead8', '#f3ead8'], 'curtains-blue': ['#23406b', '#2d5084', '#2d5084'] } as const;
  const [first, second, fringe] = colours[fitted.curtains as keyof typeof colours];
  const folds = 6;
  // Open curtains at the back of the side windows, held together in the middle
  const wide = Math.min(0.34, (window.front - window.back) * 0.42);
  b.mirrored(() => {
    for (let i = 0; i < folds; i++) {
      const quad = (from: number, to: number, y0: number, y1: number, s0: number, s1: number): [Vec, Vec, Vec, Vec] => {
        const at = (part: number, y: number, s: number): Vec => [window.back + 0.02 + wide * part * s, y, shell.at(y).half - 0.05 - (Math.round(part * folds) % 2) * 0.035];
        return [at(from, y0, s0), at(to, y0, s0), at(to, y1, s1), at(from, y1, s1)];
      };
      const [from, to] = [i / folds, (i + 1) / folds];
      const tie = window.low + (window.high - window.low) * 0.42;
      const quads = [quad(from, to, window.low - 0.04, tie, 0.85, 0.5), quad(from, to, tie, window.high + 0.02, 0.5, 1)];
      const colour = i % 2 ? second : first;
      b.faces(quads, colour, cloth);
      b.faces(quads.map(turnOver), colour, cloth);
    }
  });
  // A short one along the top of the windscreen
  const count = 14;
  const { high, half } = windscreen;
  for (let i = 0; i < count; i++) {
    const z = (part: number) => (part * 2 - 1) * half * 0.96;
    const x = (part: number, y: number) => Math.min(shell.at(y).front - 0.06 - Math.max(0, Math.abs(z(part)) - (half - 0.25)) * 0.5, shell.frontAt(y, z(part)) - 0.05) - (Math.round(part * count) % 2) * 0.03;
    const [p, q] = [i / count, (i + 1) / count];
    const strip = (low: number, top: number): [Vec, Vec, Vec, Vec] => [[x(q, low), low, z(q)], [x(p, low), low, z(p)], [x(p, top), top, z(p)], [x(q, top), top, z(q)]];
    const colour = i % 2 ? second : first;
    b.faces([strip(high - 0.12, high + 0.02), turnOver(strip(high - 0.12, high + 0.02))], colour, cloth);
    b.faces([strip(high - 0.15, high - 0.12)], fringe, cloth);
  }
}

/** How much air is between a mascot and the glass. */
const air = 0.03;

function addMascot(job: Job, cab: Cab): void {
  if (!job.fitted.mascot || job.b.isSmall) return;
  // A windscreen leans back and has round corners, so a tall mascot has to stand further behind than a small one.
  job.b.behind((y, z) => cab.shell.frontAt(y, z) - air, () => buildMascot(job, cab));
}

function buildMascot({ b, fitted }: Job, { shell, windscreen: { low, high, half } }: Cab): void {
  // Further to the side than a lit name plate
  const spot: Vec = [shell.at(low).front - 0.12, low + 0.03, half * 0.76];
  switch (fitted.mascot) {
    case 'mascot-dog': return void b.place(spot, {}, () => b.scaled([0.44, 0.44, 0.44], () => addDog(b)));
    case 'mascot-cactus': return void b.place(spot, {}, () => b.scaled([0.48, 0.48, 0.48], () => {
      b.rod(0.07, 0.1, [0, 0.05, 0], 'y', '#b5562f', cloth, 10, 0.09);
      b.ball([0.13, 0.26, 0.13], [0, 0.2, 0], '#4f9a4a', cloth);
      b.ball([0.07, 0.13, 0.07], [0, 0.22, 0.09], '#5fae57', cloth, { x: 25 });
      b.ball([0.06, 0.11, 0.06], [0, 0.25, -0.09], '#5fae57', cloth, { x: -25 });
      b.ball([0.06, 0.05, 0.06], [0, 0.34, 0], '#ef6fa0', cloth);
    }));
    case 'mascot-duck': return void b.place(spot, { y: -20 }, () => b.scaled([0.43, 0.43, 0.43], () => {
      b.ball([0.24, 0.16, 0.18], [0, 0.08, 0], '#ffd02e', { gloss: 0.5 });
      b.ball([0.14, 0.14, 0.13], [0.06, 0.2, 0], '#ffd02e', { gloss: 0.5 });
      b.ball([0.09, 0.03, 0.08], [0.14, 0.19, 0], '#f0741e', { gloss: 0.5 });
      b.mirrored(() => b.ball([0.025, 0.03, 0.02], [0.115, 0.225, 0.04], '#12161a', { gloss: 0.8 }, {}, 5));
      b.ball([0.07, 0.07, 0.05], [-0.12, 0.13, 0], '#ffd02e', { gloss: 0.5 }, { z: -30 });
    }));
    case 'mascot-dice': {
      const top = high + 0.03;
      const back = shell.at(high).front - 0.11;
      for (const [z, long, turn] of [[0.035, 0.17, 20], [0.115, 0.22, -15]] as const) {
        b.pipe([[back, top, 0.075], [back, top - long, z]], 0.004, '#f3ead8', cloth, 4);
        b.place([back, top - long - 0.07, z], { y: turn }, () => b.scaled([0.58, 0.58, 0.58], () => {
          b.block([0.12, 0.12, 0.12], [0, 0, 0], '#f6f1e4', { gloss: 0.4 }, 0.018);
          for (const [u, v] of [[-0.03, 0.03], [-0.03, 0.06], [-0.03, 0.09], [0.03, 0.03], [0.03, 0.06], [0.03, 0.09]] as const) b.box([0.004, 0.02, 0.02], [0.061, v - 0.01, u], '#a3201c');
          for (const [u, v] of [[0, 0.06], [-0.03, 0.03], [0.03, 0.09]] as const) b.mirrored(() => b.box([0.02, 0.02, 0.004], [u, v - 0.01, 0.061], '#a3201c'));
        }));
      }
      return;
    }
    case 'mascot-scarf': {
      // It lies behind the windscreen, with one end hanging down.
      const colours = [b.coat.main, b.coat.second];
      const count = 11;
      const y = high - 0.24;
      for (let i = 0; i < count; i++) {
        const z = (part: number) => (part * 2 - 1) * half * 0.78;
        const at = (part: number, up: number): Vec => {
          const h = y + up - 0.09 * Math.sin(part * Math.PI);
          return [shell.frontAt(h, z(part)) - 0.055, h, z(part)];
        };
        const quad: [Vec, Vec, Vec, Vec] = [at((i + 1) / count, 0), at(i / count, 0), at(i / count, 0.12), at((i + 1) / count, 0.12)];
        b.faces([quad, turnOver(quad)], colours[i % 2]!, cloth);
      }
      b.mirrored(() => {
        for (let i = 0; i < 5; i++) {
          const z = half * 0.78 - i * 0.03;
          b.box([0.008, 0.07, 0.014], [shell.frontAt(y - 0.05, z) - 0.06, y - 0.07, z], colours[i % 2]!, cloth);
        }
      });
    }
  }
}

/** A brown dog with one white ear, who looks out of the windscreen. */
function addDog(b: Kit): void {
  const [fur, white] = ['#a8703a', '#f3e6d2'];
  b.place([0, 0, 0], { y: 14 }, () => {
    b.ball([0.24, 0.3, 0.24], [-0.05, 0.1, 0], fur, cloth);
    b.ball([0.1, 0.22, 0.16], [0.05, 0.1, 0], white, cloth);
    b.ball([0.24, 0.22, 0.23], [0.02, 0.33, 0], fur, cloth);
    b.ball([0.17, 0.11, 0.12], [0.14, 0.29, 0], white, cloth);
    b.ball([0.05, 0.045, 0.06], [0.22, 0.315, 0], '#14100d', { gloss: 0.7 }, {}, 6);
    b.box([0.05, 0.012, 0.05], [0.18, 0.235, 0], '#e2707a', cloth);
    b.mirrored(() => b.ball([0.03, 0.04, 0.03], [0.125, 0.37, 0.06], '#14100d', { gloss: 0.9 }, {}, 6));
    b.ball([0.09, 0.19, 0.05], [-0.01, 0.33, 0.125], white, cloth, { x: -14 });
    b.ball([0.09, 0.19, 0.05], [-0.01, 0.33, -0.125], '#6e4522', cloth, { x: 14 });
    b.rod(0.095, 0.035, [0, 0.215, 0], 'y', '#c9302a', cloth, 10);
  });
}

