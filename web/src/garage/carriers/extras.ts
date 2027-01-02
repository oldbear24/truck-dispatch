import type { Kit, Vec } from '../models/kit';
import { bright, chrome, dark, plastic, steel, white } from '../models/looks';
import { wing } from './air';
import { type Fuselage, hulls } from './fuselage';
import { type CarrierLook, type CarrierModelId, inkAt, modelIn } from './look';
import { bridgeTop, deck, half, sheer } from './river';

// What one can buy for a locomotive, a plane or a boat. The names are those of the server.

const clear = '#00000000';

/** Trumpets on a foot. They look along X. */
function horns(b: Kit, [x, y, z]: Vec, lengths: readonly number[]): void {
  lengths.forEach((long, i) => {
    const side = z + (i - (lengths.length - 1) / 2) * 0.3;
    b.rod(0.035, long, [x - long / 2, y + 0.16, side], 'x', '#d9b65a', chrome, 10);
    b.rod(0.15, 0.24, [x + 0.1, y + 0.16, side], 'x', '#d9b65a', chrome, 16, 0.04);
    b.box([0.06, 0.16, 0.06], [x - 0.15, y, side], '#4b535a', steel);
    b.box([0.06, 0.16, 0.06], [x - long + 0.12, y, side], '#4b535a', steel);
  });
}

/** A lamp that looks along X, with its light. */
function lampAt(b: Kit, [x, y, z]: Vec, size: number, power: number): void {
  b.rod(size + 0.03, 0.14, [x - 0.06, y, z], 'x', '#4b535a', chrome, 16);
  b.rod(size, 0.03, [x + 0.02, y, z], 'x', bright, white, 16);
  b.lamp([x + 0.14, y, z], power, '#fff4d8');
}

/** Three strips in the colours of the company, on a pole. */
function flag(b: Kit, [x, y, z]: Vec, [long, high]: readonly [number, number], look: CarrierLook): void {
  [look.main, '#ffffff', look.second].forEach((colour, i) => {
    // It waves a little.
    for (let k = 0; k < 3; k++) b.place([x - (long / 3) * (k + 0.5), y - (i + 1) * (high / 3), z], { y: [8, -12, 10][k]! }, () => b.box([long / 3 + 0.02, high / 3, 0.015], [0, 0, 0], colour, { gloss: 0.05 }));
  });
}

/** Where the roof of a locomotive begins above the window, and a flat place on its nose between the lamps. */
const faces: Partial<Record<CarrierModelId, { roof: readonly [x: number, y: number]; nose: readonly [x: number, y: number]; /** Where the horns lie, if not behind the lamps. */ horn?: readonly [x: number, y: number] }>> = {
  rail_old: { roof: [8.15, 3.66], nose: [9.16, 1.28], horn: [5.5, 3.06] }, rail_0: { roof: [6.35, 4.12], nose: [8.04, 1.36] }, rail_2: { roof: [7.25, 4.14], nose: [9.33, 2.2] },
};
const faceOf = ({ kind, model }: CarrierLook): { roof: readonly [number, number]; nose: readonly [number, number]; horn?: readonly [number, number] } => faces[modelIn(kind, model)] ?? { roof: [7.38, 4.1], nose: [9.13, 1.5] };

/** The same for a plane: its nose behind which two stripes begin, lamps in the wing, a sign on the side and a flag on the fin. */
const planes: Partial<Record<CarrierModelId, { hull: Fuselage; nose: number; lamps: readonly Vec[]; sign: { at: Vec; wide: number }; flag: { at: Vec; wide: number } }>> = {
  air_old: { hull: hulls.air_old, nose: 7.5, lamps: [[3.35, 2.6, 6.2], [3.25, 2.64, 6.7]], sign: { at: [6.7, 2.45, 1.06], wide: 1.15 }, flag: { at: [-8.3, 5.9, 0.12], wide: 0.7 } },
  air_0: { hull: hulls.air_0, nose: 3.72, lamps: [[2.1, 2.72, 4.4], [2.08, 2.74, 4.8]], sign: { at: [4.0, 1.4, 0.71], wide: 0.95 }, flag: { at: [-5.85, 4.06, 0.12], wide: 0.5 } },
  air_1: { hull: hulls.air_1, nose: 8.0, lamps: [[wing.front + 0.06, wing.y + 0.14, 2.3], [wing.front + 0.06, wing.y + 0.14, 2.75]], sign: { at: [6.1, 2.02, 1.245], wide: 1.35 }, flag: { at: [-9.75, 6.28, 0.155], wide: 0.95 } },
  air_2: { hull: hulls.air_2, nose: 14.2, lamps: [[3.75, 2.05, 2.1], [3.45, 2.08, 2.5]], sign: { at: [11.9, 2.55, 1.72], wide: 1.9 }, flag: { at: [-15.3, 9.1, 0.19], wide: 1.3 } },
};
const planeOf = ({ kind, model }: CarrierLook) => planes[modelIn(kind, model)] ?? planes.air_1!;

/** And for a boat: the top of the pole at its stern, lamps along the deck, horns on the wheelhouse, a sign at the bow, and boxes for flowers. */
interface BoatPlaces { size: number; pole: Vec; lamps: { xs: readonly number[]; y: number; z: number }; horn: (look: CarrierLook) => Vec; /** Missing where the sign takes the place of the painted name, see seaMore.ts. */ sign?: Vec; flowers: readonly (readonly [at: Vec, long: number])[] }
const boats: Partial<Record<CarrierModelId, BoatPlaces>> = {
  river_old: { size: 0.6, pole: [-12.5, 3.1, 0], lamps: { xs: [-9, -6], y: 1.25, z: 2.75 }, horn: () => [3.0, 4.87, 0.9], sign: [7.6, 2.1, 2.62], flowers: [[[-3.4, 2.7, 1.5], 1.2]] },
  river_0: { size: 0.62, pole: [-19.35, 3.25, 0], lamps: { xs: [-8, 0, 8], y: 1.35, z: 2.52 }, horn: () => [-14.2, 3.58, 0.5], sign: [15.1, 1.92, 2.52], flowers: [[[-11.9, 2.6, 1.85], 1.6]] },
  river_1: { size: 1, pole: [-40.15, sheer(-39.6) + 2.2, 0], lamps: { xs: [-24, -12, 0, 12, 24], y: deck, z: half }, horn: (look) => [-30.6, bridgeTop(look), -0.1], sign: [32.2, sheer(32) + 0.34, 4.63], flowers: [[[-35.2, deck + 2.06, 3.6], 2.4], [[-31.2, deck + 2.06, 3.6], 1.8]] },
  river_2: { size: 1.2, pole: [-55.2, 4.75, 0], lamps: { xs: [-36, -20, -4, 12, 28], y: 2.05, z: 5.7 }, horn: (look) => [-43.9, 6.74 + (look.loads?.length ? 2.2 : 0.6), 0], sign: [45.4, 2.62, 5.55], flowers: [[[-48.6, 4.51, 4.7], 2.4], [[-44.6, 4.51, 4.7], 2.4]] },
  sea_0: { size: 1.3, pole: [-38.4, 7.2, 0], lamps: { xs: [-9, 2, 13, 24], y: 3.9, z: 6.85 }, horn: () => [-22.6, 11.7, 1.4], flowers: [[[-21, 6.6, 5.9], 2], [[-26, 6.6, 5.9], 2]] },
  sea_1: { size: 1.7, pole: [-58.2, 8.4, 0], lamps: { xs: [-28, -12, 6, 24], y: 5.4, z: 8.9 }, horn: () => [-45, 21.9, 3], sign: [43.4, 7.6, 7.6], flowers: [[[-40, 8.3, 7.4], 2.4]] },
  sea_2: { size: 2, pole: [-75.4, 10.4, 0], lamps: { xs: [-40, -20, 0, 20], y: 7.6, z: 13.6 }, horn: () => [48.4, 24.4, 3], flowers: [[[41.6, 10.4, 11.2], 3]] },
};
const boatOf = ({ kind, model }: CarrierLook) => boats[modelIn(kind, model)] ?? boats.river_1!;

/** Boats and ships have the same ones. */
const afloat: Record<string, (b: Kit, look: CarrierLook) => void> = {
  'flag-stern': (b, look) => { const { pole, size } = boatOf(look); flag(b, pole, [1.5 * size, 0.95 * size], look); },
  'lamps-deck': (b, look) => { const { lamps: { xs, y, z } } = boatOf(look); b.mirrored(() => { for (const x of xs) { b.rod(0.035, 1.5, [x, y + 0.75, z - 0.1], 'y', bright, chrome, 8); b.block([0.2, 0.1, 0.3], [x, y + 1.5, z - 0.2], '#dfe5e8', plastic, 0.02); b.box([0.16, 0.02, 0.24], [x, y + 1.48, z - 0.2], bright, white); b.lamp([x, y + 1.44, z - 0.2], 0.9, '#ffe6b0'); } }); },
  'horn-deep': (b, look) => { const { horn, size } = boatOf(look); horns(b, horn(look), size < 0.8 ? [0.8, 0.6] : [1.25, 1.0, 0.8]); },
  'sign-bow': (b, look) => { const { sign, size } = boatOf(look); if (sign) b.mirrored(() => b.picture({ kind: 'text', text: look.name || look.company, style: 'plate', colours: ['#f3efe4', '#22313d'] }, [3.5 * size, 0.62 * size], sign, [1, 0.02, -0.1], [0, 1, 0])); },
  flowers: (b, look) => b.fine(() => {
    const tones = ['#e0523f', '#f2c14b', '#ffffff', '#d868a8'];
    const row = ([x, y, z]: Vec, long: number) => { b.block([long, 0.26, 0.4], [x, y, z], '#8a5a34', plastic, 0.03); for (let i = 0; i < long / 0.26 - 1; i++) { b.ball([0.3, 0.24, 0.3], [x - long / 2 + 0.25 + i * 0.26, y + 0.3, z], '#3f7d3a', { gloss: 0.1 }); b.ball([0.19, 0.17, 0.19], [x - long / 2 + 0.25 + i * 0.26, y + 0.44, z + (i % 2 ? 0.07 : -0.07)], tones[i % 4]!, { gloss: 0.2 }); } };
    for (const [[x, y, z], long] of boatOf(look).flowers) for (const side of [1, -1]) row([x, y, z * side], long);
  }),
};
const extras: Record<CarrierLook['kind'], Record<string, (b: Kit, look: CarrierLook) => void>> = {
  train: {
    'lamps-long': (b, look) => { const { roof: [x, y] } = faceOf(look); b.box([0.07, 0.07, 1.7], [x, y, 0], dark, steel); for (const z of [-0.66, -0.22, 0.22, 0.66]) lampAt(b, [x + 0.12, y + 0.16, z], 0.13, 0.55); },
    'horn-deep': (b, look) => { const { roof: [x, y], horn = [x - 0.63, y + 0.04] } = faceOf(look); horns(b, [horn[0], horn[1], -0.75], [0.95, 0.7]); },
    'sign-front': (b, look) => {
      const { nose: [x, y] } = faceOf(look);
      b.block([0.05, 0.3, 1.16], [x, y, 0], '#8c1f23', { gloss: 0.6 }, 0.02);
      b.picture({ kind: 'text', text: look.name || look.company, style: 'plate', colours: ['#a5282a', '#ffffff'] }, [1.1, 0.26], [x + 0.04, y + 0.15, 0], [0, 0, -1], [0, 1, 0]);
    },
    flags: (b, look) => { const { nose: [x] } = faceOf(look); b.mirrored(() => { b.pipe([[x - 0.03, 1.75, 1.3], [x - 0.18, 2.75, 1.36]], 0.018, bright, chrome, 6); flag(b, [x - 0.2, 2.74, 1.36], [0.55, 0.34], look); }); },
  },
  plane: {
    'nose-stripe': (b, look) => { const { hull, nose } = planeOf(look); for (const [x0, x1] of [[nose, nose + 0.28], [nose + 0.4, nose + 0.52]] as const) hull.band(b, x0, x1, look.second, { gloss: 0.7 }, 0.012); },
    'lights-bright': (b, look) => b.mirrored(() => { for (const [x, y, z] of planeOf(look).lamps) lampAt(b, [x, y, z], 0.1, 1.6); }),
    'sign-nose': (b, look) => b.mirrored(() => { const { at, wide } = planeOf(look).sign; b.picture({ kind: 'text', text: look.name || look.company, style: 'plate', colours: ['#20303c', '#ffd35a'] }, [wide, wide * 0.22], at, [1, 0, 0.02], [0, 1, 0.34]); }),
    'flag-tail': (b, look) => b.mirrored(() => { const { at: [x, y, z], wide } = planeOf(look).flag; [look.main, '#ffffff', '#20303c'].forEach((colour, i) => b.box([wide, wide * 0.15, 0.012], [x, y - i * wide * 0.15, z], colour, { gloss: 0.5 })); }),
  },
  boat: afloat,
  ship: afloat,
};

export const extrasOf = (kind: CarrierLook['kind']): string[] => Object.keys(extras[kind]);

/** A name that this page does not know yet is left out. */
export function addExtras(b: Kit, look: CarrierLook): void {
  for (const name of look.extras ?? []) extras[look.kind][name]?.(b, look);
  if (look.kind === 'boat' && modelIn(look.kind, look.model) === 'river_1' && !look.extras?.includes('sign-bow')) {
    b.mirrored(() => b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, 33.1, 1.35, 3.2, 0.6)] }, [3.4, 0.72], [33.1, 1.35, 4.42], [0.985, 0.04, -0.17], [0, 1, 0]));
  }
}
