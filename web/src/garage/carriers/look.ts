import type { CarePart } from '../catalogue/maintenance';
import { isSecond, type Scheme } from '../models/schemes';

// How a locomotive, a plane or a boat looks. Their models are built with the kit of the trucks.

export type CarrierKind = 'train' | 'plane' | 'boat';
export interface CarrierLook {
  kind: CarrierKind;
  main: string;
  second: string;
  scheme: Scheme;
  /** What its owner calls it, and the name of the company. */
  name: string;
  company: string;
  /** Such as "193 204", "OK-NVT" or "04812345". */
  registration: string;
  /** The home port of a boat. */
  home?: string;
  /** What was bought for it, see `extras.ts`. */
  extras?: readonly string[];
  /** How dirty it is, from 0 to 1. */
  dirt?: number;
  /** The colours of the loads that are on board, in their order. A boat shows them as in `heldOn`, and behind a locomotive there are the first wagons. */
  loads?: readonly string[];
  /** In percent for each part. What is missing is new. */
  condition?: Readonly<Record<string, number>>;
}

/** The parts of each kind, and the place in the material of the trucks that shows their wear and their light. */
export const carrierParts = {
  train: { motors: 'engine', transformer: 'battery', brakes: 'brakes', wheels: 'tyres-1', collector: 'cooling', couplings: 'suspension' },
  plane: { left: 'engine', right: 'gearbox', propellers: 'cooling', tyres: 'tyres-1', flaps: 'suspension', instruments: 'battery', hull: 'body' },
  boat: { engine: 'engine', gearbox: 'gearbox', screw: 'cooling', rudder: 'suspension', pumps: 'oil', hull: 'body' },
} as const satisfies Record<CarrierKind, Record<string, CarePart>>;

/** How bright a colour is for the eye, from 0 to 1. */
const shine = (colour: string) => [1, 3, 5].reduce((sum, at, i) => sum + (Number.parseInt(colour.slice(at, at + 2), 16) / 255) ** 2.2 * [0.21, 0.72, 0.07][i]!, 0);
/** The ink that can be read on this colour. */
export const inkOn = (paint: string, darkInk = '#2b3640', brightInk = '#ffffff'): string => (shine(paint) > 0.3 ? darkInk : brightInk);
/** Where the pattern of the paint lies: from the last to the first corner, and on the body of the locomotive, the hull of the plane, or the side of the boat over the water. */
export const areas: Record<CarrierKind, readonly [x: number, y: number, long: number, tall: number]> = { train: [-9.55, 1.1, 19.1, 2.9], plane: [-10.85, 1.05, 20.17, 2.85], boat: [-40.43, 0.2, 80.68, 2.3] };
const contrast = (a: string, b: string): number => { const [x, y] = [shine(a), shine(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** The ink for a text on the painted side, which has its middle at x and y. The wished one is taken if it can be read on everything below it. */
export function inkAt({ kind, main, second, scheme }: CarrierLook, x: number, y: number, wide: number, high: number, wish = '#ffffff'): string {
  const [left, floor, long, tall] = areas[kind];
  const below = new Set<string>();
  for (let i = 0; i <= 12; i++) for (let k = 0; k <= 4; k++) below.add(isSecond(scheme, (x + wide * (i / 12 - 0.5) - left) / long, (y + high * (k / 4 - 0.5) - floor) / tall) ? second : main);
  const worst = (ink: string) => Math.min(...[...below].map((paint) => contrast(ink, paint)));
  if (worst(wish) > 1.8) return wish;
  return worst('#ffffff') > worst('#1c252d') ? '#ffffff' : '#1c252d';
}

/** So many wagons stand behind a locomotive on its page. A whole train would be 340 m long, and one could see nothing of it. */
export const shownWagons = 4;

/** So many containers a boat shows: three beside each other, four behind each other, in two layers. */
export const onDeck = 24;
/** Which colours they have: all of them up to that number, and with more loads every kind in its share. */
export const heldOn = (loads: readonly string[]): string[] =>
  (loads.length <= onDeck ? [...loads] : Array.from({ length: onDeck }, (_, i) => loads[Math.floor((i * loads.length) / onDeck)]!));

export const plainLook: Record<CarrierKind, CarrierLook> = {
  train: { kind: 'train', main: '#5fa23f', second: '#f3e6c3', scheme: 'band', name: 'Klára', company: 'Novák Trans', registration: '193 204' },
  plane: { kind: 'plane', main: '#f4f6f7', second: '#5fa23f', scheme: 'twotone', name: 'Vlaštovka', company: 'Novák Trans', registration: 'OK-NVT' },
  boat: { kind: 'boat', main: '#22384c', second: '#5fa23f', scheme: 'plain', name: 'Labe', company: 'Novák Trans', registration: '04812345', home: 'Dresden' },
};
