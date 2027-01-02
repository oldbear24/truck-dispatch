import type { FlagId } from '../catalogue/vehicles';
import type { Cab, Job } from './cab';
import { type Kit, turnOver, type Vec } from './kit';
import { bright, chrome, cloth } from './looks';

type Point = readonly [x: number, y: number];
/** Corners against the clock, from 0 to 1: from the pole to the end, and from below to above. `lift` says how far it lies on the others. */
interface Field { colour: string; corners: readonly [Point, Point, Point, Point]; lift?: number }

const band = (colour: string, low: number, high: number): Field => ({ colour, corners: [[0, low], [1, low], [1, high], [0, high]] });
/** A shield with a flat top, as wide and high as told, around the arms of Slovakia. */
const shield = (colour: string, half: number, low: number, high: number, lift: number): Field[] => {
  const [x, waist] = [0.34, low + (high - low) * 0.42];
  return [
    { colour, lift, corners: [[x - half, waist], [x + half, waist], [x + half, high], [x - half, high]] },
    { colour, lift, corners: [[x - half, waist], [x, low], [x + half, waist], [x, waist]] },
  ];
};
const bar = (colour: string, x: number, half: number, low: number, high: number, lift: number): Field => ({ colour, lift, corners: [[x - half, low], [x + half, low], [x + half, high], [x - half, high]] });

export const flags: Record<FlagId, readonly Field[]> = {
  CZ: [
    { colour: '#f4f5f6', corners: [[0.5, 0.5], [1, 0.5], [1, 1], [0, 1]] }, { colour: '#d7141a', corners: [[0, 0], [1, 0], [1, 0.5], [0.5, 0.5]] },
    { colour: '#11457e', corners: [[0, 0], [0.5, 0.5], [0, 1], [0, 0.5]] },
  ],
  DE: [band('#17191c', 2 / 3, 1), band('#d8121c', 1 / 3, 2 / 3), band('#ffce00', 0, 1 / 3)],
  AT: [band('#d22630', 2 / 3, 1), band('#f4f5f6', 1 / 3, 2 / 3), band('#d22630', 0, 1 / 3)],
  PL: [band('#f4f5f6', 0.5, 1), band('#dc143c', 0, 0.5)],
  FI: [band('#f4f5f6', 0, 1), { ...band('#18447e', 4 / 11, 7 / 11), lift: 1 }, bar('#18447e', 6.5 / 18, 1.5 / 18, 0, 4 / 11, 1), bar('#18447e', 6.5 / 18, 1.5 / 18, 7 / 11, 1, 1)],
  SK: [
    band('#f4f5f6', 2 / 3, 1), band('#0b4ea2', 1 / 3, 2 / 3), band('#e01c24', 0, 1 / 3),
    ...shield('#f4f5f6', 0.2, 0.12, 0.86, 1), ...shield('#e01c24', 0.165, 0.18, 0.81, 2),
    bar('#f4f5f6', 0.34, 0.022, 0.4, 0.75, 3), bar('#f4f5f6', 0.34, 0.09, 0.62, 0.67, 3), bar('#f4f5f6', 0.34, 0.115, 0.51, 0.56, 3), bar('#0b4ea2', 0.34, 0.1, 0.3, 0.4, 3),
  ],
};

/** Between two layers of a flag, in metres. */
const layer = 0.0025;

/** One flag, seen from both sides. `at` is its lower corner at the pole. It hangs to the left of the driver. */
function addFlag(b: Kit, id: FlagId, [x, y, z]: Vec, wide: number, high: number, isTwoSided: boolean): void {
  for (const { colour, corners, lift = 0 } of flags[id]) {
    for (const side of isTwoSided ? [1, -1] : [1]) {
      const quad = corners.map(([u, v]): Vec => [x + side * lift * layer, y + v * high, z - u * wide]) as [Vec, Vec, Vec, Vec];
      b.faces([side > 0 ? quad : turnOver(quad)], colour, cloth);
    }
  }
}

/** Small flags of the countries where a truck has been, on thin poles on the dashboard. They stand beside the driver and above a lit name plate. */
export function addFlags({ b, fitted, vehicle }: Job, { shell, windscreen: { low, half } }: Cab): void {
  const all = [...new Set(vehicle.flags ?? [])].filter((id) => id in flags);
  if (!all.length || vehicle.barn) return;
  // Dice hang in the middle of the windscreen, where some old cabs have a post. All other mascots stand in the corner.
  const from = fitted.mascot === 'mascot-dice' ? 0.19 : 0.03;
  const pitch = Math.min(0.165, (half * 0.68 - from) / all.length);
  const [wide, high] = [pitch - 0.014, (pitch - 0.014) / 1.5];
  const foot = low + (fitted.plate === 'plate-window' ? 0.245 : 0.13);
  const front = shell.at(low).front;
  // Seen from in front, the first country is on the left.
  const place = (i: number) => from + pitch * (all.length - i) - 0.007;
  if (b.isSmall) {
    // From far away, the inside of the cab cannot be seen, so they are on the glass.
    all.forEach((id, i) => {
      const z = place(i);
      addFlag(b, id, [Math.max(shell.frontAt(foot, z), shell.frontAt(foot, z - wide)) + 0.02, foot, z], wide, high, false);
    });
    return;
  }
  b.behind((y, z) => shell.frontAt(y, z) - 0.03, () => {
    const x = front - 0.26;
    b.box([0.05, 0.03, pitch * all.length], [x, low - 0.025, from + (pitch * all.length) / 2], '#2a1a14', { gloss: 0.4, dirt: 0 });
    all.forEach((id, i) => {
      const z = place(i);
      b.rod(0.0035, foot + high + 0.012 - low, [x, (low + foot + high + 0.012) / 2, z], 'y', bright, chrome, 4);
      addFlag(b, id, [x, foot, z], wide, high, true);
    });
  });
}
