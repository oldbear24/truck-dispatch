import type { Kit, Vec } from '../models/kit';
import { bright, chrome, dark, plastic, steel, white } from '../models/looks';
import { on, wing } from './air';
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
const faces: Partial<Record<CarrierModelId, { roof: readonly [x: number, y: number]; nose: readonly [x: number, y: number] }>> = {
  rail_0: { roof: [6.35, 4.12], nose: [8.04, 1.36] }, rail_2: { roof: [7.25, 4.14], nose: [9.33, 2.2] },
};
const faceOf = ({ kind, model }: CarrierLook) => faces[modelIn(kind, model)] ?? { roof: [7.38, 4.1], nose: [9.13, 1.5] };

const extras: Record<CarrierLook['kind'], Record<string, (b: Kit, look: CarrierLook) => void>> = {
  train: {
    'lamps-long': (b, look) => { const { roof: [x, y] } = faceOf(look); b.box([0.07, 0.07, 1.7], [x, y, 0], dark, steel); for (const z of [-0.66, -0.22, 0.22, 0.66]) lampAt(b, [x + 0.12, y + 0.16, z], 0.13, 0.55); },
    'horn-deep': (b, look) => { const { roof: [x, y] } = faceOf(look); horns(b, [x - 0.63, y + 0.04, -0.75], [0.95, 0.7]); },
    'sign-front': (b, look) => {
      const { nose: [x, y] } = faceOf(look);
      b.block([0.05, 0.3, 1.16], [x, y, 0], '#8c1f23', { gloss: 0.6 }, 0.02);
      b.picture({ kind: 'text', text: look.name || look.company, style: 'plate', colours: ['#a5282a', '#ffffff'] }, [1.1, 0.26], [x + 0.04, y + 0.15, 0], [0, 0, -1], [0, 1, 0]);
    },
    flags: (b, look) => { const { nose: [x] } = faceOf(look); b.mirrored(() => { b.pipe([[x - 0.03, 1.75, 1.3], [x - 0.18, 2.75, 1.36]], 0.018, bright, chrome, 6); flag(b, [x - 0.2, 2.74, 1.36], [0.55, 0.34], look); }); },
  },
  plane: {
    'nose-stripe': (b, look) => {
      const sides = b.isSmall ? 10 : 32;
      for (const [x0, x1] of [[8.0, 8.28], [8.4, 8.52]] as const) b.faces(Array.from({ length: sides }, (_, s) => [on(x0, (s / sides) * 360, 0.012), on(x1, (s / sides) * 360, 0.012), on(x1, ((s + 1) / sides) * 360, 0.012), on(x0, ((s + 1) / sides) * 360, 0.012)] as [Vec, Vec, Vec, Vec]), look.second, { gloss: 0.7 });
    },
    'lights-bright': (b) => b.mirrored(() => { for (const z of [2.3, 2.75]) lampAt(b, [wing.front + 0.06, wing.y + 0.14, z], 0.1, 1.6); }),
    'sign-nose': (b, look) => b.mirrored(() => b.picture({ kind: 'text', text: look.name || look.company, style: 'plate', colours: ['#20303c', '#ffd35a'] }, [1.35, 0.3], [6.1, 2.02, 1.245], [1, 0, 0.02], [0, 1, 0.34])),
    'flag-tail': (b, look) => b.mirrored(() => [look.main, '#ffffff', '#20303c'].forEach((colour, i) => b.box([0.95, 0.14, 0.012], [-9.75, 6.28 - i * 0.14, 0.155], colour, { gloss: 0.5 }))),
  },
  boat: {
    'flag-stern': (b, look) => flag(b, [-40.15, sheer(-39.6) + 2.2, 0], [1.5, 0.95], look),
    'lamps-deck': (b) => b.mirrored(() => { for (const x of [-24, -12, 0, 12, 24]) { b.rod(0.035, 1.5, [x, deck + 0.75, half - 0.1], 'y', bright, chrome, 8); b.block([0.2, 0.1, 0.3], [x, deck + 1.5, half - 0.2], '#dfe5e8', plastic, 0.02); b.box([0.16, 0.02, 0.24], [x, deck + 1.48, half - 0.2], bright, white); b.lamp([x, deck + 1.44, half - 0.2], 0.9, '#ffe6b0'); } }),
    'horn-deep': (b, look) => horns(b, [-30.6, bridgeTop(look), -0.1], [1.25, 1.0, 0.8]),
    'sign-bow': (b, look) => b.mirrored(() => b.picture({ kind: 'text', text: look.name || look.company, style: 'plate', colours: ['#f3efe4', '#22313d'] }, [3.5, 0.62], [32.2, sheer(32) + 0.34, 4.63], [1, 0.02, -0.1], [0, 1, 0])),
    flowers: (b) => b.fine(() => {
      const tones = ['#e0523f', '#f2c14b', '#ffffff', '#d868a8'];
      const row = (x: number, z: number, long: number) => { b.block([long, 0.26, 0.4], [x, deck + 2.06, z], '#8a5a34', plastic, 0.03); for (let i = 0; i < long / 0.26 - 1; i++) { b.ball([0.3, 0.24, 0.3], [x - long / 2 + 0.25 + i * 0.26, deck + 2.36, z], '#3f7d3a', { gloss: 0.1 }); b.ball([0.19, 0.17, 0.19], [x - long / 2 + 0.25 + i * 0.26, deck + 2.5, z + (i % 2 ? 0.07 : -0.07)], tones[i % 4]!, { gloss: 0.2 }); } };
      for (const z of [-3.6, 3.6]) { row(-35.2, z, 2.4); row(-31.2, z, 1.8); }
    }),
  },
};

export const extrasOf = (kind: CarrierLook['kind']): string[] => Object.keys(extras[kind]);

/** A name that this page does not know yet is left out. */
export function addExtras(b: Kit, look: CarrierLook): void {
  for (const name of look.extras ?? []) extras[look.kind][name]?.(b, look);
  if (look.kind === 'boat' && !look.extras?.includes('sign-bow')) {
    b.mirrored(() => b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, 33.1, 1.35, 3.2, 0.6)] }, [3.4, 0.72], [33.1, 1.35, 4.42], [0.985, 0.04, -0.17], [0, 1, 0]));
  }
}
