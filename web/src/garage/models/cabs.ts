import type { Fitted } from '../catalogue/rules';
import { type Brand, plateOf } from '../catalogue/vehicles';
import { addDoor, addFloorOfCab, addIndicator, addInside, addLower, addWipers, type Cab, type Job, onBumper } from './cab';
import { blend, type Kit, type Look, type Point } from './kit';
import { bright, chrome, dark, plastic, white } from './looks';
import { type Column, type Ring, Shell, type Skin } from './shell';
import { addNumber } from './number';

/** The shape of the modern cabs of one maker. X is measured from the front axle. */
interface Shape {
  front: number;
  half: number;
  round: Point;
  /** Lower and upper edge of the windscreen, and how far its upper edge lies behind the lower one. */
  low: number;
  high: number;
  lean: number;
  /** Heights of the roof: of a normal and of a high cab. */
  roof: number;
  highRoof: number;
  /** Back of the cab: without a bed, and with one. */
  back: number;
  bedBack: number;
  sill: number;
  /** Lower edge of the cab itself, over the arch of the wheel. */
  foot: number;
  bumper: { out: number; low: number; high: number; colour: string; look: Look };
}

/** Those who still build trucks. The others have a file of their own for each cab. */
export type ModernBrand = Exclude<Brand, 'grantl' | 'zorza'>;

const shapes: Record<ModernBrand, Shape> = {
  vltan: {
    front: 1.38, half: 1.22, round: [0.34, 0.36], low: 1.94, high: 2.84, lean: 0.24, roof: 3.12, highRoof: 3.72, back: -0.5, bedBack: -0.98, sill: 0.62, foot: 1.24,
    bumper: { out: 0.1, low: 0.34, high: 0.72, colour: dark, look: plastic },
  },
  fjellmark: {
    front: 1.42, half: 1.23, round: [0.28, 0.24], low: 1.98, high: 2.92, lean: 0.34, roof: 3.2, highRoof: 3.84, back: -0.5, bedBack: -1.0, sill: 0.58, foot: 1.24,
    bumper: { out: 0.07, low: 0.3, high: 0.66, colour: dark, look: plastic },
  },
  brockhorn: {
    front: 1.42, half: 1.25, round: [0.13, 0.12], low: 2.02, high: 2.84, lean: 0.1, roof: 3.14, highRoof: 3.76, back: -0.52, bedBack: -1.02, sill: 0.64, foot: 1.24,
    bumper: { out: 0.2, low: 0.36, high: 0.86, colour: '#2b3138', look: { gloss: 0.4, rust: 0.8 } },
  },
  passero: {
    front: 1.2, half: 1.1, round: [0.32, 0.34], low: 1.62, high: 2.46, lean: 0.3, roof: 2.7, highRoof: 2.7, back: -0.45, bedBack: -0.9, sill: 0.5, foot: 1.12,
    bumper: { out: 0.1, low: 0.28, high: 0.58, colour: dark, look: plastic },
  },
};

function makeCab(s: Shape, kind: Fitted['cab']): Cab {
  const { front, half, round, low, high, lean, roof } = s;
  const back = kind === 'cab-day' ? s.back : s.bedBack;
  const isHigh = kind === 'cab-high';
  const top = isHigh ? s.highRoof : roof;
  const [door, pillar] = [s.back + 0.06, s.back + 0.15];
  const window = front - round[0] - 0.12;
  const small: Point = [Math.max(0.2, round[0]), Math.max(0.16, round[1])];
  const rings: Ring[] = [
    { y: s.foot, front: front - 0.03, back, half: half - 0.01, round, cuts: [door, pillar, window] },
    { y: low - 0.42, front: front + 0.015, back, half, round, cuts: [door, pillar, window] },
    { y: low, front, back, half: half - 0.005, round, cuts: [door, pillar, window] },
    { y: high, front: front - lean, back, half: half - 0.055, round, cuts: [door, pillar, window - lean * 0.92] },
    ...(isHigh
      ? [
        { y: high + 0.2, front: front - lean - 0.07, back, half: half - 0.06, round, cuts: [door, pillar, window - lean - 0.06] },
        { y: top - 0.22, front: front - lean - 0.34, back, half: half - 0.08, round: small, cuts: [door, pillar, window - lean - 0.34] },
        { y: top, front: front - lean - 0.66, back: back + 0.03, half: half - 0.24, round: small, cuts: [door, pillar + 0.02, Math.max(pillar + 0.06, window - lean - 0.7)] },
      ]
      : [
        { y: roof - 0.1, front: front - lean - 0.12, back, half: half - 0.08, round: small, cuts: [door, pillar, window - lean - 0.12] },
        { y: roof, front: front - lean - 0.42, back: back + 0.04, half: half - 0.24, round: small, cuts: [door, pillar, Math.max(pillar + 0.05, window - lean - 0.46)] },
      ]),
  ];
  return {
    shell: new Shell(rings), windscreen: { low, high, half: half - round[1] * 0.45 }, window: { back: pillar, front: window, low, high }, door: { back: door + 0.03, low: s.foot + 0.05 },
    roof: { y: top - 0.01, front: front - lean - (isHigh ? 0.62 : 0.4), back: back + 0.06, half: half - 0.26 },
    bumper: { x: front + s.bumper.out - 0.03, low: s.bumper.low, high: s.bumper.high, half: half + 0.03 }, plate: { y: low - 0.085, width: 0.8 },
    floor: s.foot + 0.05, sill: s.sill, waist: [s.foot + 0.16, low - 0.04],
  };
}

/** A modern cab with the face of its maker. */
export function addModernCab({ b, vehicle, fitted, damage }: Job, brand: ModernBrand): Cab {
  const s = shapes[brand];
  const cab = makeCab(s, fitted.cab);
  const { shell } = cab;
  const pillar: Skin = ['#14191e', { gloss: 0.85, dirt: 0.7 }];
  const skin = (row: number, column: Column): Skin => {
    if (row === 2) {
      if (column === 'side2') return { frame: [0.05, 0.05, 0.05, 0.05] };
      if (column === 'side1' || column === 'side3' || column === 'corner0') return pillar;
      if (column.startsWith('corner')) return s.round[1] > 0.2 ? { frame: [0.05, 0, 0.05, column === 'corner1' ? 0.03 : 0] } : pillar;
      if (column.startsWith('front')) return { frame: [0.05, 0, 0.05, 0] };
    }
    return b.paint();
  };
  const [paint, look] = b.paint();
  shell.build(b, skin, { steps: s.round[1] > 0.2 ? 3 : 1, lining: '#8d8f90', top: [paint, look] });
  addLower(b, { front: s.front - 0.03, back: Math.min(shell.at(s.foot).back, -0.76), half: s.half - 0.01, sill: s.sill, top: s.foot, round: s.round, arch: 0.665, axle: 0.55, bumper: s.bumper, isHanging: damage > 1 });
  addFloorOfCab(b, cab);
  addInside(b, cab);
  addDoor(b, cab, blend(b.coat.main, '#0c1118', 0.6));
  addWipers(b, cab);
  faces[brand]({ b, s, cab });
  b.shine([s.front + 3.5, 0], [6.6, 4.8], '#ffeccb', 0.6);
  onBumper(b, { high: s.bumper.high, half: s.half - 0.01 }, damage > 1, () => {
    addNumber(b, plateOf(vehicle), [s.front + s.bumper.out + 0.012, (s.bumper.low + s.bumper.high) / 2, 0], 1, 0.04);
    if (damage) {
      // A dent in the bumper, held by tape
      b.place([s.front + s.bumper.out - 0.006, (s.bumper.low + s.bumper.high) / 2, -0.6], {}, () => {
        const long = s.bumper.high - s.bumper.low - 0.06;
        b.box([0.02, long, 0.07], [0, -long / 2, 0], '#b8bcc0', { gloss: 0.3 }, { x: 24 });
        b.box([0.03, long, 0.07], [0, -long / 2, 0], '#a9adb1', { gloss: 0.3 }, { x: -24 });
      });
    }
  });
  return cab;
}

interface Face { b: Kit; s: Shape; cab: Cab }

const faces: Record<ModernBrand, (face: Face) => void> = {
  /** Two round eyes and a grille that smiles. */
  vltan: ({ b, s: { front, foot, low } }) => {
    const y = foot - 0.12;
    const smile: Point[] = [[-0.72, 0.46], [0.72, 0.46], [0.7, 0.3], [0.52, 0.1], [0.28, 0.01], [0, -0.02], [-0.28, 0.01], [-0.52, 0.1], [-0.7, 0.3]];
    b.part('cooling', () => {
      b.facing(smile, 0.12, [front + 0.045, y, 0], '#14181c', plastic, 0.03);
      b.fine(() => {
        const edge = [...smile.slice(1), smile[0]!];
        b.pipe(edge.map(([z, up]) => [front + 0.045, y + up, z]), 0.022, bright, chrome, 6);
        for (const [up, half] of [[0.34, 0.66], [0.22, 0.6], [0.1, 0.46]] as const) b.box([0.03, 0.045, half * 2], [front + 0.05, y + up, 0], '#4a545e', plastic);
      });
    });
    b.mirrored(() => {
      b.rod(0.215, 0.16, [front - 0.05, 0.96, 0.86], 'x', '#171c21', { gloss: 0.7 }, 18);
      b.rod(0.185, 0.03, [front + 0.04, 0.96, 0.86], 'x', bright, chrome, 18);
      b.rod(0.15, 0.04, [front + 0.05, 0.96, 0.86], 'x', '#f4f9fc', white, 16);
      b.lamp([front + 0.2, 0.96, 0.86], 1.05, '#ffefcf');
      addIndicator(b, [front - 0.12, foot + 0.12, 1.02], [0.16, 0.08, 0.2]);
    });
    b.picture({ kind: 'text', text: 'VLTAN', style: 'plate', colours: ['#14181c', '#e3e9ee'] }, [0.44, 0.1], [front + 0.02, low - 0.315, 0], [0, 0, -1], [0, 1, 0]);
  },
  /** Tall, narrow lamps, and a light line in the shape of a mountain over the grille. */
  fjellmark: ({ b, s: { front, low } }) => {
    const mountain: Point[] = [[-0.86, 0], [0.86, 0], [0.84, 0.62], [0.5, 0.72], [0.22, 0.98], [0, 0.82], [-0.22, 1.06], [-0.5, 0.72], [-0.84, 0.62]];
    const y = low - 1.2;
    b.part('cooling', () => {
      b.facing(mountain, 0.1, [front + 0.04, y, 0], '#12171c', plastic, 0.02);
      b.fine(() => {
        for (let i = 0; i < 7; i++) b.box([0.025, 0.03, 1.56], [front + 0.045, y + 0.07 + i * 0.085, 0], i % 2 ? '#3d4853' : '#77848f', { gloss: 0.6, metal: 0.4 });
      });
      const ridge = mountain.slice(2);
      b.pipe(ridge.map(([z, up]) => [front + 0.05, y + up, z]), 0.024, '#eaf3ff', { gloss: 0.9, dirt: 0.5, glow: '#cfe4ff', glowPower: 0.45 }, 5);
    });
    b.mirrored(() => {
      b.place([front - 0.08, 0.76, 1.03], { y: -26 }, () => {
        b.block([0.16, 0.78, 0.24], [0, 0, 0], '#151a20', { gloss: 0.8 }, 0.04);
        b.block([0.06, 0.66, 0.075], [0.07, 0.06, -0.05], '#f4f9fc', white, 0.02);
        b.fine(() => {
          for (const up of [0.08, 0.29, 0.5]) b.block([0.05, 0.16, 0.08], [0.07, up, 0.05], '#dbe7f2', { gloss: 1, dirt: 0.5, glow: '#fff3d6', glowPower: 0.35 }, 0.02);
        });
      });
      b.lamp([front + 0.12, 1.12, 1.0], 1.0, '#e6f0ff');
      addIndicator(b, [front - 0.02, 0.62, 0.72], [0.09, 0.05, 0.26]);
    });
    b.picture({ kind: 'text', text: 'FJELLMARK', style: 'plate', colours: ['#12171c', '#dfe9f3'] }, [0.62, 0.09], [front + 0.075, y - 0.075, 0], [0, 0, -1], [0, 1, 0]);
  },
  /** A square jaw with a chrome bar bent like horns. */
  brockhorn: ({ b, s: { front, low, bumper } }) => {
    b.part('cooling', () => {
      const [y, high] = [bumper.high - 0.02, low - bumper.high - 0.26];
      b.facing([[-0.68, 0], [0.68, 0], [0.8, high], [-0.8, high]], 0.13, [front + 0.075, y, 0], bright, chrome, 0.03);
      b.facing([[-0.61, 0.07], [0.61, 0.07], [0.72, high - 0.07], [-0.72, high - 0.07]], 0.04, [front + 0.085, y, 0], '#101417', plastic);
      b.fine(() => {
        for (let i = -4; i <= 4; i++) b.bar([front + 0.09, y + 0.08, i * 0.137], [front + 0.09, y + high - 0.08, i * 0.16], 0.05, '#b8c1c9', chrome);
      });
    });
    const horn = low - 0.16;
    b.pipe([-1, -0.86, -0.66, 0.66, 0.86, 1].map((part) => [front + 0.1 - (Math.abs(part) > 0.9 ? 0.03 : 0), horn + (Math.abs(part) > 0.9 ? 0.2 : Math.abs(part) > 0.7 ? 0.05 : 0), part * 1.13]), 0.045, bright, chrome, 9);
    b.mirrored(() => {
      b.ball([0.1, 0.1, 0.1], [front + 0.07, horn + 0.2, 1.13], bright, chrome);
      b.block([0.18, 0.62, 0.36], [front - 0.02, 0.9, 1.02], '#1a1f25', { gloss: 0.5 }, 0.03);
      for (const y of [0.94, 1.22]) {
        b.block([0.05, 0.25, 0.28], [front + 0.07, y, 1.02], '#f4f9fc', white, 0.02);
        b.lamp([front + 0.18, y + 0.12, 1.02], 0.8, '#ffefcf');
      }
      addIndicator(b, [front + 0.06, 1.55, 1.04], [0.08, 0.08, 0.26]);
      b.fine(() => b.box([0.5, 0.05, 0.1], [front - 0.1, bumper.high, 1.2], bright, chrome));
    });
    b.picture({ kind: 'text', text: 'BROCKHORN', style: 'plate', colours: ['#1a1f25', '#e9d9b5'] }, [0.7, 0.1], [front + 0.02, horn + 0.095, 0], [0, 0, -1], [0, 1, 0]);
  },
  /** Big slanted eyes and a small beak. */
  passero: ({ b, s: { front, low } }) => {
    b.mirrored(() => {
      b.place([front - 0.05, 0.72, 0.72], { y: -30 }, () => {
        const eye: Point[] = [[-0.3, 0.08], [0.12, 0], [0.34, 0.14], [0.34, 0.42], [-0.12, 0.32]];
        const small = eye.map(([z, y]): Point => [0.05 + (z - 0.05) * 0.8, 0.2 + (y - 0.2) * 0.78]);
        b.facing(eye, 0.12, [0.06, 0, 0], '#151a1f', { gloss: 0.7 }, 0.02);
        b.facing(small, 0.05, [0.075, 0, 0], '#f4f9fc', white, 0.012);
        b.fine(() => b.box([0.012, 0.035, 0.4], [0.08, 0.055, 0.02], '#ff9620', { gloss: 1, glow: '#ff8a14', glowPower: 0.4 }, { x: 8 }));
      });
      b.lamp([front + 0.14, 0.94, 0.78], 0.75, '#eef4ff');
    });
    b.part('cooling', () => {
      const y = 0.64;
      b.facing([[-0.4, 0.62], [0.4, 0.62], [0.34, 0.2], [0, 0], [-0.34, 0.2]], 0.1, [front + 0.04, y, 0], '#14191e', plastic, 0.025);
      b.fine(() => { for (const [up, w] of [[0.5, 0.68], [0.39, 0.66], [0.28, 0.62], [0.17, 0.42]] as const) b.box([0.025, 0.03, w], [front + 0.045, y + up, 0], '#7c8994', chrome); });
      b.facing([[-0.2, 0.15], [0.2, 0.15], [0, -0.13]], 0.1, [front + 0.085, y + 0.52, 0], b.coat.second, { gloss: 0.7 }, 0.018);
    });
    new Shell([{ y: low - 0.1, front, back: 0.8, half: 1.1, round: [0.32, 0.34] }, { y: low, front, back: 0.8, half: 1.1, round: [0.32, 0.34] }]).trim(b, [low - 0.075, low - 0.03], 0.008, '#14191e', plastic);
  },
};

