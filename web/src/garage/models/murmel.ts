import { isDone } from '../catalogue/barn';
import { plateOf } from '../catalogue/vehicles';
import { addDoor, addFloorOfCab, addInside, addRearWindow, addWipers, type Cab, type Job, onBumper } from './cab';
import { type Kit, type Look, type Point, type Vec } from './kit';
import { addBoards, addEmptyCab, addNest, addOpenEngine, addWelds, addWires } from './found';
import { loft } from './loft';
import { bright, chrome, dark, iron, plastic, steel, white } from './looks';
import { addNumber } from './number';
import { type Column, Shell, type Skin } from './shell';

// The Grantl H 55 of the fifties, which everybody calls Murmel: a long bonnet, big swept fenders, and a face that has got up on the
// wrong side. X is measured from the front axle, which is far in front of the cab.

const round: Point = [0.3, 0.36];
const cuts = [-1.6, -1.5, -0.86];
const shell = new Shell([
  { y: 0.986, front: -0.4, back: -1.72, half: 1.06, round, cuts },
  { y: 1.5, front: -0.4, back: -1.74, half: 1.12, round, cuts },
  { y: 1.86, front: -0.42, back: -1.74, half: 1.11, round, cuts },
  { y: 2.42, front: -0.58, back: -1.7, half: 1.03, round, cuts: [-1.58, -1.48, -0.96] },
  { y: 2.6, front: -0.68, back: -1.64, half: 0.95, round: [0.36, 0.4], cuts: [-1.56, -1.46, -1.06] },
  { y: 2.72, front: -0.86, back: -1.54, half: 0.8, round: [0.36, 0.4], cuts: [-1.48, -1.42, -1.24] },
  { y: 2.77, front: -1.04, back: -1.42, half: 0.58, round: [0.2, 0.3], cuts: [-1.4, -1.36, -1.26] },
]);

const cab: Cab = {
  shell, windscreen: { low: 1.86, high: 2.42, half: 0.86 }, window: { back: -1.5, front: -0.86, low: 1.86, high: 2.42 }, door: { back: -1.56, low: 1.06 },
  roof: { y: 2.75, front: -0.98, back: -1.5, half: 0.66 }, bumper: { x: 1.3, low: 0.46, high: 0.68, half: 1.14 }, plate: { y: 1.75, width: 0.5 },
  floor: 1.045, sill: 0.6, waist: [1.1, 1.8],
};

const [arch, axle] = [0.68, 0.55];
/** The highest line of a fender, from the running board up over the wheel and down again. */
function crown(x: number): number {
  if (x > 0.05) return 0.72 + 0.62 * Math.sqrt(Math.max(0, 1 - ((x - 0.05) / 1.02) ** 2));
  const s = Math.max(0, (x + 1.2) / 1.25);
  return 0.84 + 0.5 * s * s * (3 - 2 * s);
}

function addFenders(b: Kit): void {
  const look: Look = { gloss: 0.5, rust: 1 };
  const all = b.isSmall ? [-1.2, -0.68, -0.35, 0.05, 0.42, 0.68, 0.95, 1.05] : [-1.2, -1.02, -0.86, -0.74, -0.68, -0.6, -0.46, -0.26, -0.05, 0.14, 0.32, 0.47, 0.6, 0.68, 0.79, 0.9, 0.99, 1.05];
  const rib = (x: number): Vec[] => {
    const high = crown(x);
    const wide = 1.17 - 0.34 * Math.max(0, (x - 0.35) / 0.7) ** 2 - 0.05 * Math.max(0, (-0.5 - x) / 0.7);
    const lip = Math.min(high - 0.04, Math.abs(x) < arch ? axle + Math.sqrt(arch * arch - x * x) : x > 0 ? 0.715 : 0.6);
    const at = (z: number, down: number): Vec => [x, Math.max(lip, high - down), z];
    return [at(0.42, 0.05), at(0.68, 0.005), at(wide - 0.24, 0.02), at(wide - 0.1, 0.09), at(wide - 0.02, 0.21), at(wide, 0.36), [x, lip, wide]];
  };
  b.mirrored(() => {
    const ribs = all.map(rib);
    // It ends above the bumper, which hangs free in front of it.
    ribs.push(ribs.at(-1)!.map(([x, , z]): Vec => [x + 0.004, 0.715, z]));
    ribs.unshift(ribs[0]!.map(([x, , z]): Vec => [x - 0.004, 0.6, z]));
    loft(b, ribs, b.coat.second, look, (i) => [all[Math.max(0, Math.min(i - 1, all.length - 1))]! * 0.8, 0.5, 0.75]);
    // The running board, with rubber on it
    b.block([0.72, 0.07, 0.42], [-1.42, 0.575, 0.94], b.coat.second, look, 0.02);
    b.fine(() => { for (const z of [0.84, 0.92, 1.0, 1.08]) b.box([0.64, 0.012, 0.03], [-1.42, 0.644, z], dark, plastic); });
    b.box([0.56, 0.42, 0.05], [-1.44, 0.62, 0.9], b.coat.second, look);
  });
  b.box([arch * 2 + 0.1, 0.72, 0.9], [0, 0.45, 0], '#14181c', plastic);
}

/** Half of the width, and the upper and lower edge of the bonnet. */
const bonnet: readonly (readonly [x: number, wide: number, top: number, low: number])[] = [[-0.46, 0.66, 1.88, 0.92], [0, 0.61, 1.84, 0.9], [0.45, 0.55, 1.77, 0.88], [0.8, 0.49, 1.68, 0.86], [1.0, 0.44, 1.58, 0.84], [1.1, 0.39, 1.48, 0.84]];

function addBonnet(b: Kit): void {
  const [paint, look] = b.paint();
  const half = ([x, wide, top, low]: (typeof bonnet)[number]): Vec[] => [[x, low, wide], [x, top - 0.44, wide + 0.01], [x, top - 0.2, wide * 0.95], [x, top - 0.07, wide * 0.74], [x, top - 0.015, wide * 0.38], [x, top, 0]];
  const ribs = bonnet.map((r) => { const right = half(r); return [...right, ...right.slice(0, -1).toReversed().map(([x, y, z]): Vec => [x, y, -z])]; });
  loft(b, ribs, paint, look, (i) => [bonnet[i]![0], 1.2, 0]);
  const nose = ribs.at(-1)!;
  // The nose is closed around the grille.
  b.faces(nose.slice(0, 5).map((p, i): [Vec, Vec, Vec, Vec] => [nose[10 - i]!, p, nose[i + 1]!, nose[9 - i]!]), paint, look);
  b.fine(() => {
    b.pipe(bonnet.map(([x, , top]): Vec => [x, top + 0.008, 0]), 0.014, bright, chrome, 5);
    // Slots for the hot air, and a handle on each side
    b.mirrored(() => {
      for (let i = 0; i < 6; i++) { const x = -0.22 + i * 0.13; const wide = 0.645 - 0.13 * (x + 0.46); b.box([0.045, 0.24, 0.02], [x, 1.1, wide], '#14181c', plastic, { y: 7 }); }
      b.box([0.16, 0.03, 0.03], [0.62, 1.32, 0.535], bright, chrome, { y: 8 });
    });
  });
}

/** An oval grille, whose upper edge is pulled down in the middle like a frown. */
function addFace(b: Kit, hasLamps: boolean, hasBonnet: boolean): void {
  const count = b.isSmall ? 10 : 22;
  const oval = (grow: number): Point[] => Array.from({ length: count }, (_, i): Point => {
    const a = (i / count) * Math.PI * 2;
    const z = (0.335 + grow) * Math.cos(a);
    return [z, Math.min(1.13 + (0.36 + grow) * Math.sin(a), 1.33 + grow + 0.42 * Math.abs(z))];
  });
  b.part('cooling', () => {
    b.facing(oval(0.035), 0.12, [1.13, 0, 0], bright, chrome, 0.02);
    b.facing(oval(-0.005), 0.1, [1.136, 0, 0], '#101418', plastic);
    b.fine(() => {
      for (let i = -4; i <= 4; i++) {
        const z = i * 0.066;
        const [low, high] = [1.13 - 0.34 * Math.sqrt(1 - (z / 0.335) ** 2), Math.min(1.13 + 0.34 * Math.sqrt(1 - (z / 0.335) ** 2), 1.32 + 0.42 * Math.abs(z))];
        b.rod(0.011, high - low, [1.142, (low + high) / 2, z], 'y', bright, chrome, 6);
      }
      b.box([0.02, 0.05, 0.62], [1.14, 1.1, 0], bright, chrome);
    });
  });
  let isRight = true;
  b.mirrored(() => {
    const [x, y, z] = [0.8, 1.27, 0.84];
    const isGone = !hasLamps && !isRight;
    isRight = false;
    // The lamps stand on the fenders, and each has a lid over it that makes him look tired of everybody.
    b.rod(0.05, 0.2, [x - 0.03, y - 0.17, z], 'y', b.coat.second, { gloss: 0.7 }, 8, 0.07);
    b.ball([0.42, 0.34, 0.34], [x - 0.04, y, z], b.coat.second, { gloss: 0.6, rust: 0.8 }, {}, 9);
    b.rod(0.175, 0.05, [x + 0.1, y, z], 'x', bright, chrome, 18);
    if (isGone) {
      b.rod(0.15, 0.01, [x + 0.122, y, z], 'x', '#14110f', { gloss: 0.1 }, 16);
      addWires(b, [x + 0.12, y, z]);
    } else {
      b.rod(0.15, 0.03, [x + 0.125, y, z], 'x', '#fffbe9', white, 16);
      b.fine(() => b.ball([0.08, 0.28, 0.28], [x + 0.135, y, z], '#fffbe9', white, {}, 10));
    }
    b.place([x + 0.13, y + 0.075, z], { x: -17 }, () => {
      b.block([0.13, 0.12, 0.4], [0, 0.02, 0], b.coat.main, { gloss: 0.75, rust: 0.6 }, 0.045);
    });
    b.lamp([x + 0.24, y - 0.03, z], 0.95, '#ffe9bf');
    // Arms that come out where today a lamp flashes
    b.box([0.05, 0.22, 0.03], [-1.64, 2.0, 1.09], '#ff9620', { gloss: 0.9, glow: '#ff8a14', glowPower: 0.35 });
  });
  // A marmot of chrome stands on the bonnet and looks out for trouble.
  if (hasBonnet) b.fine(() => {
    b.ball([0.09, 0.15, 0.08], [0.98, 1.67, 0], bright, chrome, {}, 8).ball([0.075, 0.07, 0.065], [1.0, 1.76, 0], bright, chrome, {}, 8);
    b.mirrored(() => b.ball([0.025, 0.03, 0.02], [0.985, 1.8, 0.024], bright, chrome, {}, 5));
  });
}

/** The cab of Murmel with everything in front of it. */
export function addMurmelCab(job: Job): Cab {
  const { b, vehicle, damage } = job;
  const [hasBody, hasPaint, hasEngine, hasCab] = (['body', 'paint', 'engine', 'cab'] as const).map((step) => isDone(vehicle, step));
  const skin = (row: number, column: Column): Skin => {
    if (row === 2) {
      if (column === 'side2') return { frame: [0.05, 0.05, 0.05, 0.05] };
      if (column.startsWith('front')) return { frame: [0.06, 0.03, 0.06, 0.03] };
    }
    return b.paint();
  };
  const [top, look] = b.paint();
  b.hasGlass = hasCab!;
  shell.build(b, skin, { steps: 3, frontCuts: [0], lining: '#7a6a52', top: [top, look], bottom: [iron, steel] });
  b.hasGlass = true;
  if (!hasCab) addBoards(b, shell, cab.windscreen);
  if (!hasBody) addNest(b, [-1.2, 2.755, 0.2]);
  if (hasBody && !hasPaint) addWelds(b, shell, [[[-1.62, 1.0], [-1.12, 1.0], [-1.2, 1.3], [-1.6, 1.26]], [[-0.98, 1.02], [-0.76, 1.02], [-0.78, 1.5], [-0.9, 1.52]]]);
  shell.trim(b, [1.775, 1.815], 0.018, bright, chrome);
  addRearWindow(b, shell, [1.94, 2.34], 0.42);
  addFenders(b);
  if (hasEngine) addBonnet(b);
  else {
    addOpenEngine(b, [0.12, 0.98, 0]);
    // Without the bonnet, two bars hold the grille.
    b.mirrored(() => b.box([0.26, 0.05, 0.05], [0.97, 0.98, 0.24], iron, steel));
  }
  addFace(b, hasBody!, hasEngine!);
  onBumper(b, cab.bumper, damage > 1, () => {
    const { low, high, half } = cab.bumper;
    const ring = (y: number, less: number) => ({ y, front: 1.3 - less, back: 0.9, half: half - less, round: [0.26, 0.4] as Point });
    new Shell([ring(low, 0.03), ring(low + 0.04, 0), ring(high - 0.04, 0), ring(high, 0.03)]).build(b, () => [bright, { ...chrome, rust: 1 }], { steps: 4, top: [bright, chrome], bottom: [bright, chrome] });
    b.mirrored(() => b.box([0.5, 0.12, 0.1], [0.8, 0.5, 0.42], iron, steel));
    b.fine(() => b.mirrored(() => b.ball([0.09, 0.3, 0.09], [1.31, 0.6, 0.44], bright, chrome, {}, 8)));
    addNumber(b, plateOf(vehicle), [1.317, 0.57, 0], 1, 0.04);
  });
  addFloorOfCab(b, cab);
  if (hasCab) addInside(b, cab);
  else addEmptyCab(b, cab);
  addDoor(b, cab, '#1a1210', [bright, chrome]);
  if (hasCab) addWipers(b, cab);
  if (hasBody) b.shine([5.0, 0], [6.2, 4.4], '#ffe2ae', 0.55);
  return cab;
}
