import { plateOf } from '../catalogue/vehicles';
import { addDoor, addFloorOfCab, addIndicator, addInside, addLower, addWipers, type Cab, type Job, onBumper } from './cab';
import type { Point } from './kit';
import { bright, chrome, dark, plastic, white } from './looks';
import { type Column, Shell, type Skin } from './shell';
import { addNumber } from './number';

const round: Point = [0.46, 0.5];

const shell = new Shell([
  { y: 1.24, front: 1.16, back: -0.95, half: 1.2, round, cuts: [-0.42, -0.3, 0.5] },
  { y: 1.5, front: 1.24, back: -0.95, half: 1.22, round, cuts: [-0.42, -0.3, 0.55] },
  { y: 1.84, front: 1.22, back: -0.95, half: 1.21, round, cuts: [-0.42, -0.3, 0.6] },
  { y: 2.62, front: 0.98, back: -0.95, half: 1.12, round, cuts: [-0.42, -0.3, 0.38] },
  { y: 2.8, front: 0.88, back: -0.93, half: 1.06, round: [0.5, 0.5], cuts: [-0.42, -0.3, 0.25] },
  { y: 2.93, front: 0.64, back: -0.86, half: 0.92, round: [0.5, 0.45], cuts: [-0.42, -0.3, 0.1] },
  { y: 2.99, front: 0.3, back: -0.72, half: 0.68, round: [0.4, 0.4], cuts: [-0.42, -0.3, -0.12] },
]);

const cab: Cab = {
  shell, windscreen: { low: 1.84, high: 2.62, half: 0.98 }, window: { back: -0.3, front: 0.6, low: 1.84, high: 2.62 }, door: { back: -0.36, low: 1.3 },
  roof: { y: 2.97, front: 0.42, back: -0.76, half: 0.8 }, bumper: { x: 1.36, low: 0.42, high: 0.76, half: 1.24 }, plate: { y: 1.74, width: 0.8 },
  floor: 1.28, sill: 0.7, waist: [1.3, 1.8],
};

/** The cab of Božena: a round face with big eyes, a split windscreen and a grille that smiles. */
export function addBozenaCab({ b, vehicle, damage }: Job): Cab {
  const window = 2; // the row with the windows
  const skin = (row: number, column: Column): Skin => {
    if (row === window) {
      if (column === 'side2') return { frame: [0.05, 0.05, 0.05, 0.05] };
      if (column === 'corner1' && b.isSmall) return { frame: [0.05, 0, 0.05, 0.05] };
      if (column.startsWith('corner') && column !== 'corner0') return { frame: [0.05, 0, 0.05, column === 'corner1' ? 0.04 : 0] };
      if (column.startsWith('front')) return { frame: [0.05, 0.035, 0.05, 0] };
      if (column === 'corner0' && b.isSmall) return { frame: [0.05, 0, 0.05, 0.2] };
    }
    return b.paint();
  };
  const [top, topLook] = b.paint();
  shell.build(b, skin, { steps: 4, frontCuts: [0], lining: '#8f8468', top: [top, topLook] });
  addLower(b, {
    front: 1.16, back: -0.95, half: 1.2, sill: cab.sill, top: 1.24, round, arch: 0.665, axle: 0.55, shade: 0.12,
    bumper: { out: 0.2, low: 0.42, high: 0.76, colour: b.coat.second, look: { gloss: 0.6, rust: 1 } }, isHanging: damage > 1,
  });
  shell.trim(b, [1.77, 1.82], 0.022, bright, chrome);
  // A stripe that somebody painted by hand
  shell.trim(b, [1.4, 1.54], 0.006, b.coat.second, { gloss: 0.6, rust: 0.4 });
  addFloorOfCab(b, cab);
  addInside(b, cab);
  addDoor(b, cab, '#1f3315', [bright, chrome]);
  addWipers(b, cab);
  addFace(b, vehicle, damage);
  return cab;
}

function addFace(b: Job['b'], vehicle: Job['vehicle'], damage: Job['damage']): void {
  const smile: Point[] = [[-0.56, 0.5], [0.56, 0.5], [0.6, 0.38], [0.5, 0.17], [0.3, 0.05], [0, 0], [-0.3, 0.05], [-0.5, 0.17], [-0.6, 0.38]];
  const small = smile.map(([z, y]): Point => [z * 0.88, 0.05 + y * 0.82]);
  b.part('cooling', () => {
    b.facing(smile, 0.14, [1.275, 1.1, 0], b.coat.second, { gloss: 0.65, rust: 0.5 }, 0.025, -3);
    b.facing(small, 0.05, [1.29, 1.1, 0], '#101417', plastic, 0, -3);
    if (!b.isSmall) {
      for (const [y, half] of [[0.4, 0.5], [0.29, 0.49], [0.18, 0.4]] as const) b.box([0.05, 0.035, half * 2], [1.285 + y * 0.05, 1.1 + y, 0], bright, chrome);
    }
  });
  b.mirrored(() => {
    b.rod(0.215, 0.24, [1.14, 1.02, 0.83], 'x', b.coat.second, { gloss: 0.65, rust: 0.5 }, 18);
    b.rod(0.17, 0.05, [1.255, 1.02, 0.83], 'x', '#f6fafc', white, 16);
    b.fine(() => b.ball([0.09, 0.32, 0.32], [1.275, 1.02, 0.83], '#f6fafc', white, {}, 10));
    b.lamp([1.4, 1.02, 0.83], 1.1, '#ffe9bf');
    addIndicator(b, [1.08, 1.5, 0.98], [0.16, 0.1, 0.16]);
  });
  onBumper(b, { high: 0.76, half: 1.24 }, damage > 1, () => {
    if (damage) {
      // A dent in the bumper, held by tape
      b.place([1.356, 0.6, -0.55], {}, () => {
        b.box([0.02, 0.3, 0.07], [0, -0.15, 0], '#b8bcc0', { gloss: 0.3 }, { x: 24 });
        b.box([0.03, 0.3, 0.07], [0, -0.15, 0], '#a9adb1', { gloss: 0.3 }, { x: -24 });
      });
    }
    b.fine(() => {
      for (const z of [0.42, -0.42]) b.box([0.06, 0.1, 0.09], [1.38, 0.5, z], dark, plastic);
    });
    addNumber(b, plateOf(vehicle), [1.374, 0.57, 0], 1, 0.03);
  });
  b.shine([4.6, 0], [6.4, 4.6], '#ffe2ae', 0.6);
}
