import { isDone } from '../catalogue/barn';
import { plateOf } from '../catalogue/vehicles';
import { addDoor, addFloorOfCab, addIndicator, addInside, addLower, addRearWindow, addWipers, type Cab, type Job, onBumper } from './cab';
import { addBoards, addEmptyCab, addNest, addWelds, addWires } from './found';
import { arc, type Kit, type Look, type Vec } from './kit';
import { loft } from './loft';
import { bright, chrome, plastic, white } from './looks';
import { addNumber } from './number';
import { type Column, Shell, type Skin } from './shell';

// The Zorza Pelikan of the sixties: a bubble with a windscreen around the corners, and a light chin below it that looks as if there were
// a fish in it. X is measured from the front axle.

const shell = new Shell([
  { y: 1.2, front: 1.42, back: -0.92, half: 1.17, round: [0.66, 0.7], cuts: [-0.4, -0.28, 0.42] },
  { y: 1.46, front: 1.5, back: -0.94, half: 1.21, round: [0.68, 0.72], cuts: [-0.4, -0.28, 0.46] },
  { y: 1.82, front: 1.42, back: -0.94, half: 1.2, round: [0.68, 0.72], cuts: [-0.4, -0.28, 0.4] },
  { y: 2.52, front: 1.04, back: -0.92, half: 1.1, round: [0.62, 0.68], cuts: [-0.4, -0.28, 0.2] },
  { y: 2.72, front: 0.86, back: -0.88, half: 1.0, round: [0.6, 0.62], cuts: [-0.4, -0.28, 0.08] },
  { y: 2.86, front: 0.54, back: -0.78, half: 0.82, round: [0.5, 0.5], cuts: [-0.4, -0.28, -0.08] },
  { y: 2.93, front: 0.16, back: -0.62, half: 0.55, round: [0.3, 0.32], cuts: [-0.4, -0.32, -0.22] },
]);

const cab: Cab = {
  shell, windscreen: { low: 1.82, high: 2.52, half: 0.96 }, window: { back: -0.28, front: 0.44, low: 1.82, high: 2.52 }, door: { back: -0.34, low: 1.26 },
  roof: { y: 2.91, front: 0.3, back: -0.66, half: 0.66 }, bumper: { x: 1.5, low: 0.44, high: 0.64, half: 1.16 }, plate: { y: 1.7, width: 0.6 },
  floor: 1.24, sill: 0.68, waist: [1.26, 1.78],
};

/** The chin: how wide it is at a height. It begins below the windscreen as a point on both sides and gets narrow at the bottom. */
const chin = (y: number) => (y > 1.52 ? 0.62 + (y - 1.52) * 1.35 : 0.62 - (1.52 - y) * 0.42);

function addChin(b: Kit, isClosed: boolean): void {
  const heights = [0.72, 0.86, 1.02, 1.2, 1.33, 1.46, 1.58, 1.7, 1.76];
  /** Below the cab the chin goes straight on, down to the bumper. */
  const front = (y: number, z: number) => shell.frontAt(Math.max(1.2, y), z);
  const steps = b.isSmall ? 4 : 10;
  const rib = (y: number, out = 0.022): Vec[] => Array.from({ length: steps + 1 }, (_, i): Vec => { const z = chin(y) * ((i / steps) * 2 - 1); return [front(y, z) + out, y, z]; });
  const skin = (colour: string, look: Look) => loft(b, heights.map((y) => rib(y)), colour, look, (i) => [0, heights[i]!, 0]);
  if (isClosed) skin(b.coat.second, { gloss: 0.8, rust: 0.8 });
  else {
    // The chin comes off for the engine, and one looks at the radiator with its fan.
    skin('#0d1012', { gloss: 0.05 });
    b.part('cooling', () => {
      const core = (y: number, out: number, wide: number): Vec[] => [-1, -0.5, 0, 0.5, 1].map((part): Vec => [front(y, wide * part) + out, y, wide * part]);
      for (let y = 0.82; y < 1.7; y += b.isSmall ? 0.4 : 0.075) b.pipe(core(y, 0.026, Math.min(0.5, chin(y) - 0.08)), 0.014, '#7d7467', { gloss: 0.3, metal: 0.3, rust: 1 }, 4);
      b.fine(() => {
        b.pipe(arc([1.26, 0], 0.33, 0, 360, 14).map(([y, z]): Vec => [front(y, z) + 0.05, y, z]), 0.022, '#59534a', { gloss: 0.3, rust: 1 }, 5);
        for (let i = 0; i < 4; i++) b.place([front(1.26, 0) + 0.05, 1.26, 0], { x: i * 45 }, () => b.box([0.012, 0.6, 0.08], [0, -0.3, 0], '#a39d90', { gloss: 0.3, rust: 1 }));
        b.rod(0.06, 0.05, [front(1.26, 0) + 0.06, 1.26, 0], 'x', '#59534a', { gloss: 0.3, rust: 1 }, 8);
      });
    });
  }
  // Its edge of chrome, which is also what one sees of its sides
  b.mirrored(() => b.pipe(heights.map((y): Vec => [front(y, chin(y)) + 0.012, y, chin(y)]), 0.02, bright, chrome, 6));
  b.pipe(rib(1.76), 0.018, bright, chrome, 5);
  b.pipe(rib(0.72, 0.012), 0.018, bright, chrome, 5);
  if (isClosed) b.part('cooling', () => b.fine(() => {
    // The mouth: slots that get shorter to the bottom
    for (const [k, y] of [1.36, 1.24, 1.12, 1.0].entries()) {
      const wide = 0.46 - k * 0.05;
      const line = (up: number, out: number): Vec[] => Array.from({ length: 7 }, (_, i): Vec => { const z = wide * (i / 3 - 1); return [front(y + up, z) + out, y + up + 0.05 * (z / wide) ** 2, z]; });
      b.pipe(line(0, 0.03), 0.026, '#12171b', plastic, 6);
      b.pipe(line(0.034, 0.038), 0.012, bright, chrome, 5);
    }
  }));
}

function addFace(b: Kit, hasLamps: boolean, hasChin: boolean): void {
  let isRight = true;
  b.mirrored(() => {
    const isGone = !hasLamps && !isRight;
    isRight = false;
    const [y, z] = [1.02, 0.86];
    const x = shell.frontAt(1.2, z) - 0.06;
    b.rod(0.2, 0.3, [x - 0.08, y, z], 'x', b.coat.main, { gloss: 0.75, rust: 0.7 }, 18);
    b.rod(0.205, 0.05, [x + 0.08, y, z], 'x', bright, chrome, 18);
    if (isGone) {
      b.rod(0.165, 0.01, [x + 0.102, y, z], 'x', '#14110f', { gloss: 0.1 }, 16);
      addWires(b, [x + 0.1, y, z]);
    } else {
      b.rod(0.165, 0.03, [x + 0.105, y, z], 'x', '#f8fbfb', white, 16);
      b.fine(() => b.ball([0.09, 0.31, 0.31], [x + 0.115, y, z], '#f8fbfb', white, {}, 10));
    }
    b.lamp([x + 0.25, y, z], 1.05, '#fff0cc');
    addIndicator(b, [shell.frontAt(1.42, 0.98) + 0.0, 1.4, 0.98], [0.12, 0.08, 0.12]);
  });
  // A bird with a long beak flies over the chin.
  if (hasChin) b.fine(() => {
    const x = shell.front(1.62)[0] + 0.05;
    b.facing([[-0.3, 0.03], [-0.1, 0.0], [0, -0.035], [0.1, 0.0], [0.3, 0.03], [0.1, 0.045], [0, 0.03], [-0.1, 0.045]], 0.02, [x, 1.62, 0], bright, chrome);
    b.box([0.14, 0.02, 0.025], [x + 0.03, 1.605, 0], '#f0a53a', { gloss: 0.6 });
  });
}

/** The cab of Pelikan, which is round in every direction. */
export function addPelikanCab(job: Job): Cab {
  const { b, vehicle, damage } = job;
  const [hasBody, hasPaint, hasEngine, hasCab] = (['body', 'paint', 'engine', 'cab'] as const).map((step) => isDone(vehicle, step));
  const skin = (row: number, column: Column): Skin => {
    if (row === 2) {
      if (column === 'side2') return { frame: [0.05, 0.05, 0.05, 0.05] };
      // One piece of glass on each side, from the middle to the door
      if (column === 'corner0') return { frame: [0.05, 0, 0.05, 0.06] };
      if (column.startsWith('corner')) return { frame: [0.05, 0, 0.05, 0] };
      if (column.startsWith('front')) return { frame: [0.05, 0.025, 0.05, 0] };
    }
    return b.paint();
  };
  const [top, look] = b.paint();
  b.hasGlass = hasCab!;
  shell.build(b, skin, { steps: 5, frontCuts: [0], lining: '#7c8078', top: [top, look] });
  addLower(b, {
    front: 1.42, back: -0.92, half: 1.17, sill: cab.sill, top: 1.2, round: [0.66, 0.7], arch: 0.66, axle: 0.55, shade: 0,
    bumper: { out: 0.1, low: cab.bumper.low, high: cab.bumper.high, colour: bright, look: { ...chrome, rust: 1 } }, isHanging: damage > 1, hasSteps: false,
  });
  b.hasGlass = true;
  if (!hasCab) addBoards(b, shell, cab.windscreen);
  if (!hasBody) addNest(b, [-0.2, 2.925, 0.16]);
  if (hasBody && !hasPaint) addWelds(b, shell, [[[-0.86, 1.24], [-0.44, 1.24], [-0.5, 1.5], [-0.84, 1.56]], [[0.1, 1.24], [0.5, 1.24], [0.48, 1.42], [0.16, 1.5]]]);
  shell.trim(b, [1.775, 1.81], 0.02, bright, chrome);
  addRearWindow(b, shell, [1.98, 2.44], 0.5);
  addChin(b, hasEngine!);
  addFace(b, hasBody!, hasEngine!);
  onBumper(b, { high: cab.bumper.high, half: 1.17 }, damage > 1, () => addNumber(b, plateOf(vehicle), [1.538, 0.54, 0], 1, 0.04));
  addFloorOfCab(b, cab);
  if (hasCab) addInside(b, cab);
  else addEmptyCab(b, cab);
  addDoor(b, cab, '#12353a', [bright, chrome]);
  if (hasCab) addWipers(b, cab);
  if (hasBody) b.shine([4.9, 0], [6.6, 4.6], '#fff0cc', 0.6);
  return cab;
}
