import type { Look } from './camera';
import { type Ends, type Fitter, type Helper, workAt } from './helper';
import { type Aside, asideAt } from './motion';
import { chance } from './path';
import type { RideStage } from './stages';

// What stands at the road where a truck stops, as plain data. All places are metres: ahead of the origin of the truck, and to the right
// of its lane. The front of a truck is 5 metres ahead, and the back of its trailer 7.5 metres behind.

export const propNames = [
  'police', 'policeVan', 'worksVan', 'worksLorry', 'fireEngine', 'car', 'wreck', 'lorry', 'lorryBlue', 'lorryGreen', 'digger', 'forklift', 'special',
  'barrier', 'cone', 'triangle', 'mast', 'lampPost', 'parkSign', 'checkSign', 'worksSign',
  'worker', 'officer', 'flagman', 'camera', 'crew', 'marcher', 'marcherSign',
  'kiosk', 'bench', 'scaleHouse', 'scale', 'ramp', 'hopper', 'gantry', 'pallets', 'heap',
  'tree', 'boxes', 'sheep', 'cow', 'fountain', 'puddle', 'pit', 'spotlight', 'trolley', 'rope', 'container', 'grain', 'trailerClosed', 'trailerTipper', 'trailerFrame', 'pump', 'canopy', 'fuelSign', 'workshop1', 'workshop2', 'workshop3',
] as const;
export type PropName = (typeof propNames)[number];

export interface Placed { prop: PropName; ahead: number; side: number; /** Degrees to the left. At 0 it looks along the road. */ turn: number }

/** Something that moves: it drives off when the road is free, comes from behind and waits, is put there by the mechanic, takes over what is too much, steps aside, or works. */
export interface Mover extends Placed { way: 'queue' | 'behind' | 'placed' | 'aside' | 'load' | 'sway' | 'trolley' | 'rope' | 'container' | 'pour' | 'spray' | 'taken' | 'left' | 'takesOver' | 'carries'; /** Counted from the front, or a number that makes it differ. */ order: number }

/** A lamp that flashes. */
export interface Flash { ahead: number; side: number; up: number; colour: 'blue' | 'orange' | 'fire'; /** From 0 to 1, when it flashes. */ phase: number; /** The mover on which it is, by its number in the list. */ on?: number }

export interface Layout {
  aside: Aside;
  /** Asphalt beside the road: how far it reaches to the right, and from where to where. The slip roads come on top. */
  pad: { width: number; from: number; to: number } | null;
  props: Placed[];
  movers: Mover[];
  flashes: Flash[];
  /** Seconds after the end until the way is free. */
  clears: number;
  /** Nobody else drives in this direction, and on a narrow road also in the other one. */
  isBlocked: boolean;
  isWide: boolean;
  /** Who sits in the truck, or stands beside it. */
  driver: 'in' | 'beside' | 'away';
  hasWarning: boolean;
  look: Look;
  /** Who comes to repair it. */
  helper: Helper | null;
  /** Who works at it in the workshop. */
  fitter: Fitter | null;
  /** The text of the display of a scale. */
  display: { ahead: number; side: number; text: string; isBad: boolean } | null;
}

/** Slip roads are this long. */
export const slip = 58;
const straight: Aside = { side: 0, enter: [-2, -1], leave: [1, 2] };

const plain = (): Layout => ({ isWide: true, aside: straight, pad: null, props: [], movers: [], flashes: [], clears: 0.6, isBlocked: false, driver: 'in', hasWarning: false, look: 'around', helper: null, fitter: null, display: null });

export interface Road { /** Edge of the asphalt on the right. */ right: number; /** Whether there is a second lane on the left for the same direction. */ isWide: boolean }

/** A normal truck with its trailer. */
const usual: Ends = [4.8, -7.5];

/** What belongs to a stage. `seed` makes two rest areas differ. On a long bridge there is no room beside the road. `ends` are those of the vehicle that stops. */
export function layoutOf(stage: RideStage, road: Road, trailer: string | null, seed: number, hasRoom = true, ends = usual): Layout {
  if (!hasRoom) return onTheRoad(stage, road, ends);
  switch (stage.kind) {
    case 'break': case 'rest': return restArea(stage.kind, seed);
    case 'check': return weighStation(stage);
    case 'repair': return breakdown(stage, road, ends);
    case 'loading': case 'unloading': return atRamp(stage.kind, trailer);
    case 'swap': return changing(stage);
    case 'refuel': return fuelStation();
    case 'service': return workshop(stage, ends);
    case 'trouble': {
      const layout = trouble(stage.cause ?? 'jam', road, seed);
      return { ...layout, movers: [...layout.movers, ...behind(road.isWide, seed)] };
    }
    default: return plain();
  }
}

/** Without room for a car park, the truck stands at the edge of the road. */
function onTheRoad(stage: RideStage, { right, isWide }: Road, ends: Ends): Layout {
  if (stage.kind === 'driving') return plain();
  const side = isWide ? 3.1 : Math.max(0, right - 1.3);
  if (stage.kind === 'repair') { const layout = breakdown(stage, { right, isWide }, ends); return { ...layout, pad: null }; }
  if (stage.kind === 'service') return { ...workshop(stage, ends, side), aside: { side, enter: [-62, -14], leave: [22, 80] }, pad: null, props: [] };
  const layout: Layout = { ...plain(), aside: { side, enter: [-62, -14], leave: [22, 80] }, hasWarning: true, look: 'help' };
  if (stage.kind !== 'check') return layout;
  return { ...layout, props: [{ prop: 'police', ahead: 15, side: side + 0.2, turn: 0 }, { prop: 'officer', ahead: 7.4, side: side - 0.8, turn: 180 }], flashes: blueLights(15, side + 0.2, 1.62, 0) };
}

/** A lane on the asphalt beside the road. */
const parkedAt = (side: number): Aside => ({ side, enter: [-34 - slip, -26], leave: [16, 24 + slip] });

function restArea(kind: 'break' | 'rest', seed: number): Layout {
  const lorries: PropName[] = ['lorry', 'lorryBlue', 'lorryGreen'];
  const spots = [[-24, 14.6], [-3, 14.6], [19, 14.6], [21, 9]] as const;
  return {
    ...plain(), aside: parkedAt(9), pad: { width: 25, from: -40, to: 38 }, driver: kind === 'rest' ? 'away' : 'beside',
    props: [
      ...spots.flatMap(([ahead, side], i): Placed[] => (chance(seed, i, 101) < 0.86 ? [{ prop: lorries[Math.floor(chance(seed, i, 102) * 3)]!, ahead, side, turn: 0 }] : [])),
      { prop: 'kiosk', ahead: 1, side: 22, turn: 0 }, { prop: 'bench', ahead: -10, side: 21, turn: 90 }, { prop: 'bench', ahead: -15, side: 21.5, turn: 80 },
      { prop: 'car', ahead: 13, side: 20.5, turn: 90 }, { prop: 'lampPost', ahead: -19, side: 18.4, turn: 0 }, { prop: 'lampPost', ahead: 12, side: 18.4, turn: 0 }, { prop: 'parkSign', ahead: -98, side: 7.2, turn: 0 },
    ],
  };
}

/** The pump for trucks stands beside the cab, where one sees it. The roof is over the cars, because nobody would see the truck below it. */
function fuelStation(): Layout {
  return {
    ...plain(), aside: parkedAt(9), pad: { width: 25, from: -40, to: 38 }, driver: 'beside',
    props: [
      { prop: 'pump', ahead: 5.4, side: 12.2, turn: 0 }, { prop: 'canopy', ahead: -3, side: 18.4, turn: 0 }, { prop: 'car', ahead: -4.5, side: 16.2, turn: 0 }, { prop: 'car', ahead: 1, side: 20.8, turn: 180 },
      { prop: 'kiosk', ahead: 15, side: 21.4, turn: 0 }, { prop: 'fuelSign', ahead: -98, side: 7.2, turn: 0 }, { prop: 'lampPost', ahead: 24, side: 18.4, turn: 0 }, { prop: 'lampPost', ahead: -22, side: 18.4, turn: 0 },
    ],
  };
}

/** The own workshop as it looks in the yard. Its doors look at the truck, and the mechanic works in front of it. */
function workshop({ level = 1 }: RideStage, ends: Ends, side = 9): Layout {
  return {
    ...plain(), aside: parkedAt(side), pad: { width: 25, from: -40, to: 38 }, driver: 'beside', fitter: { side, work: workAt(null, side, ends) },
    props: [
      { prop: `workshop${level}`, ahead: -1, side: 18.6, turn: 180 }, { prop: 'pallets', ahead: -17, side: 21, turn: 0 },
      { prop: 'lampPost', ahead: 13, side: 18.4, turn: 0 }, { prop: 'lampPost', ahead: -21, side: 18.4, turn: 0 },
    ],
  };
}

function weighStation({ isTooHeavy = false, tonnes = 39.4 }: RideStage): Layout {
  return {
    ...plain(), aside: parkedAt(9), pad: { width: 25, from: -40, to: 38 },
    props: [
      { prop: 'scale', ahead: -1.4, side: 9, turn: 0 }, { prop: 'scaleHouse', ahead: 3, side: 17.4, turn: 0 }, { prop: 'policeVan', ahead: -14, side: 15.4, turn: 0 }, { prop: 'police', ahead: 17, side: 13.6, turn: 28 },
      { prop: 'officer', ahead: 4.2, side: 6.4, turn: -90 }, { prop: 'officer', ahead: 9.4, side: 11.6, turn: 170 }, { prop: 'checkSign', ahead: -96, side: 7.2, turn: 0 }, { prop: 'lampPost', ahead: -20, side: 18.4, turn: 0 },
      { prop: 'cone', ahead: 12, side: 11.4, turn: 0 }, { prop: 'cone', ahead: -12, side: 11.2, turn: 0 }, { prop: 'cone', ahead: -12, side: 6.8, turn: 0 },
    ],
    movers: isTooHeavy ? [{ prop: 'lorryGreen', ahead: -32, side: 9, turn: 0, way: 'takesOver', order: 0 }, { prop: 'forklift', ahead: -4, side: 12.8, turn: 0, way: 'carries', order: 0 }] : [],
    flashes: [...blueLights(17, 13.6, 1.62, 28), ...blueLights(-13, 15.4, 2.5, 0)],
    display: { ahead: 11, side: 14.6, text: `${tonnes.toFixed(1)} t`, isBad: isTooHeavy },
  };
}

function blueLights(ahead: number, side: number, up: number, turn: number): Flash[] {
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  return [0.5, -0.5].map((across, i) => ({ ahead: ahead + across * sin - 0.2 * cos, side: side + across * cos, up, colour: 'blue', phase: i * 0.5 }));
}

/** From the end of the broken vehicle to the origin of the service truck. So its lights warn everybody who comes. */
const behindIt = 15;

function breakdown({ helpAt = null, isQuick = true, cause, help }: RideStage, { right, isWide }: Road, ends: Ends): Layout {
  // On a motorway there is room beside the lane. Elsewhere, two wheels stand in the grass.
  const side = isWide ? 3.1 : Math.max(2.4, right);
  const ahead = ends[1] - behindIt;
  const look = help ?? { kind: isQuick ? 'quick' as const : 'cheap' as const };
  const cones = [[ahead - 7, side - 1.5], [ahead - 11.5, side - 0.9], [ahead - 16, side - 0.3], [ends[0] - 3.6, side - 3.1], [ends[0] + 1.6, side - 2.9]] as const;
  return {
    ...plain(), aside: { side, enter: [-62, -14], leave: [22, 80] }, pad: isWide ? null : { width: right + 4, from: ahead - 6, to: 14 }, driver: 'beside', hasWarning: true, look: 'help',
    props: [{ prop: 'triangle', ahead: ahead - 34, side: side + 0.4, turn: 0 }],
    movers: helpAt === null ? [] : cones.map(([ahead, side], order): Mover => ({ prop: 'cone', ahead, side, turn: 0, way: 'placed', order })),
    helper: helpAt === null ? null : { look, ahead, side: side + 0.1, work: workAt(cause, side, ends) },
  };
}

const standing = { curtain: 'trailerClosed', reefer: 'trailerClosed', tipper: 'trailerTipper', container: 'trailerFrame' } as const;

/** The new trailer waits beside the truck, and in the middle of the stage it is behind it, and the old one stands there. */
function changing({ takes, leaves }: RideStage): Layout {
  const at = (kind: keyof typeof standing, side: number, way: 'taken' | 'left'): Mover => ({ prop: standing[kind], ahead: -1, side, turn: 0, way, order: 0 });
  return {
    ...plain(), aside: parkedAt(9), pad: { width: 25, from: -40, to: 38 }, driver: 'beside',
    props: [{ prop: 'lampPost', ahead: 12, side: 21, turn: 0 }, { prop: 'pallets', ahead: -14, side: 21, turn: 0 }],
    movers: [...(takes ? [at(takes, 13, 'taken')] : []), ...(leaves ? [at(leaves, 17, 'left')] : [])],
  };
}

function atRamp(kind: 'loading' | 'unloading', trailer: string | null): Layout {
  const base: Layout = { ...plain(), look: trailer === 'tipper' || trailer === 'container' ? 'around' : 'ramp', aside: parkedAt(9), pad: { width: 25, from: -40, to: 38 }, driver: 'beside', props: [{ prop: 'lampPost', ahead: 16, side: 21, turn: 0 }] };
  const add = (props: Placed[], movers: Mover[] = []): Layout => ({ ...base, props: [...base.props, ...props], movers });
  if (trailer === 'tipper') {
    return add(kind === 'loading' ? [{ prop: 'hopper', ahead: -3, side: 9, turn: 0 }, { prop: 'heap', ahead: -22, side: 17, turn: 0 }] : [{ prop: 'heap', ahead: -13.5, side: 9, turn: 0 }, { prop: 'heap', ahead: -8, side: 18, turn: 40 }],
      kind === 'loading' ? [{ prop: 'grain', ahead: -3, side: 9, turn: 0, way: 'pour', order: 0 }] : [{ prop: 'digger', ahead: 3, side: 18.5, turn: 140, way: 'sway', order: 4 }]);
  }
  if (trailer === 'container') return add([{ prop: 'gantry', ahead: -3, side: 12.5, turn: 0 }], (['trolley', 'rope', 'container'] as const).map((prop) => ({ prop, ahead: -3, side: 12.5, turn: 0, way: prop, order: 0 })));
  return add([{ prop: 'ramp', ahead: -2, side: 20.5, turn: 0 }, { prop: 'pallets', ahead: -14, side: 15, turn: 0 }], [{ prop: 'forklift', ahead: -3, side: 14, turn: 90, way: 'load', order: kind === 'loading' ? 1 : -1 }]);
}

/** Cars and trucks that wait in front of the truck, on one lane or on two. */
function queue(count: number, isWide: boolean, seed: number): { movers: Mover[]; long: number } {
  const movers: Mover[] = [];
  let long = 0;
  for (const [lane, side] of (isWide ? [0, -3.75] : [0]).entries()) {
    let ahead = lane ? -2 + 5 * chance(seed, 7, 110) : 8.5;
    for (let i = 0; i < count; i++) {
      const isLorry = chance(seed + i, lane, 111) > 0.7 && i > (lane ? 2 : 0);
      const half = isLorry ? 7.8 : 2.2;
      ahead += half;
      movers.push({ prop: isLorry ? (['lorry', 'lorryBlue', 'lorryGreen'] as const)[Math.floor(chance(seed + i, lane, 112) * 3)]! : 'car', ahead, side: side + 0.3 * (chance(seed + i, lane, 113) - 0.5), turn: 0, way: 'queue', order: i });
      ahead += half + 1.8 + 2 * chance(seed + i, lane, 114);
    }
    long = Math.max(long, ahead);
  }
  return { movers, long };
}

/** Whoever comes later waits behind the truck. The first ones are cars, over which one can see. */
function behind(isWide: boolean, seed: number): Mover[] {
  return (isWide ? [0, -3.75] : [0]).flatMap((side, lane) => {
    let ahead = lane ? -6 : -8.8;
    return Array.from({ length: isWide ? 4 : 5 }, (_, i): Mover => {
      const isLorry = i > 2 && chance(seed + i, lane, 131) > 0.4;
      const half = isLorry ? 7.8 : 2.2;
      ahead -= 2 * half + 1.8 + 2 * chance(seed + i, lane, 132);
      return { prop: isLorry ? 'lorryGreen' : 'car', ahead: ahead + half, side: side + 0.3 * (chance(seed + i, lane, 133) - 0.5), turn: 0, way: 'behind', order: i * 2 + lane };
    });
  });
}

/** Somebody who holds everybody back, and lets them go in the end. */
const flagman = (ahead: number, isWide: boolean): Mover => ({ prop: 'flagman', ahead, side: isWide ? -3.4 : -2.6, turn: 180, way: 'aside', order: 0 });
const spread = (prop: PropName, spots: readonly (readonly [ahead: number, side: number, turn?: number])[]): Placed[] => spots.map(([ahead, side, turn = 0]) => ({ prop, ahead, side, turn }));

function trouble(cause: string, { right, isWide }: Road, seed: number): Layout {
  const jam = queue(isWide ? 11 : 13, isWide, seed);
  if (!known.has(cause)) return { ...plain(), isWide, look: 'ahead', movers: jam.movers, clears: 1.4, isBlocked: true };

  // One car waits in front of the truck. Before it, something is on the right lane, and later all pass it on the left.
  const { movers, long } = queue(1, false, seed);
  const from = long + 5;
  const base: Layout = {
    ...plain(), isWide, look: 'trouble', isBlocked: true, clears: 3.2, movers: [...movers, flagman(from - 3, isWide)],
    aside: { side: isWide ? -3.75 : -3.1, enter: [2, from + 1], leave: [from + 34, from + 66] },
  };
  const add = (props: Placed[], more: Mover[] = [], flashes: Flash[] = []): Layout => ({ ...base, props, movers: [...base.movers, ...more], flashes });
  const cones = spread('cone', [0, 1, 2, 3, 4, 5].map((i) => [from + i * 6, 1.9 - 3.6 * Math.min(1, i / 2)] as const));
  const lights = (at: number, side: number, up: number) => blueLights(at, side, up, 0);
  switch (cause) {
    case 'burning_car': return add([...cones, ...spread('wreck', [[from + 13, 1, 24]]), ...spread('fireEngine', [[from + 26, 0.8]]), ...spread('worker', [[from + 17, 2.8, 170], [from + 18.4, 0.2, 200]])], [], [
      ...lights(from + 28.4, 0.8, 3.25), ...[0, 1, 2, 3].map((i): Flash => ({ ahead: from + 12.4 + (i % 2) * 1.3, side: 0.7 + (i > 1 ? 0.6 : 0), up: 1.2 + i * 0.35, colour: 'fire', phase: i * 0.27 }))]);
    case 'lost_load': return add([...cones, ...spread('boxes', [[from + 9, 0.4], [from + 15, 1.6, 50], [from + 21, -0.4, 120]]), ...spread('lorryBlue', [[from + 36, right - 0.6]]), ...spread('worker', [[from + 12, 2.6, 80], [from + 18, 1.6, 200]])]);
    case 'fallen_tree': return add([...cones, ...spread('tree', [[from + 14, 2.4, 78]]), ...spread('worker', [[from + 11, -0.4, 10], [from + 18, 1.2, 190]]), ...spread('worksVan', [[from + 26, 1.2]])]);
    case 'animals': return { ...base, props: spread('lorryGreen', [[from + 46, right + 3.4]]), movers: [...movers, ...Array.from({ length: 11 }, (_, i): Mover => ({ prop: i % 4 === 3 ? 'cow' : 'sheep', ahead: from - 2 + (i % 4) * 4.4 + 2 * chance(seed, i, 120), side: -4 + 7.5 * chance(seed, i, 121), turn: 360 * chance(seed, i, 122), way: 'aside', order: i }))], aside: straight };
    case 'burst_pipe': return add([...cones, ...spread('puddle', [[from + 13, 0.8]]), ...spread('pit', [[from + 13, 0.8]]), ...spread('barrier', [[from + 6, 0.6, 90], [from + 21, 0.6, 90]]), ...spread('worksLorry', [[from + 29, 0.8]]), ...spread('worker', [[from + 17, 2.2, 120], [from + 9, 2.4, 40]])], [{ prop: 'fountain', ahead: from + 13, side: 0.8, turn: 0, way: 'spray', order: 0 }]);
    case 'bridge_joint': return add([...cones, ...spread('pit', [[from + 14, 0.4]]), ...spread('barrier', [[from + 5, 0.4, 90], [from + 23, 0.4, 90]]), ...spread('worker', [[from + 11.6, 1.2, 0], [from + 16.8, -0.4, 180]]), ...spread('worksVan', [[from + 30, 0.6]])]);
    case 'demonstration': return { ...base, props: [], aside: straight, flashes: lights(0, 0, 1.62).map((flash) => ({ ...flash, on: movers.length })), movers: [...movers, { prop: 'police', ahead: from + 30, side: 0.6, turn: 0, way: 'queue', order: 1 }, ...Array.from({ length: 18 }, (_, i): Mover => ({ prop: i % 3 ? 'marcher' : 'marcherSign', ahead: from + (i % 6) * 2.6 + chance(seed, i, 123), side: -5 + Math.floor(i / 6) * 3.4 + chance(seed, i, 124), turn: 180, way: 'aside', order: i }))] };
    case 'film_team': return add([...cones, ...spread('camera', [[from + 9, 1.4, 20]]), ...spread('spotlight', [[from + 7, 3.4, 10], [from + 22, 3.2, 170]]), ...spread('crew', [[from + 8.2, 2.4, 10], [from + 8, 0.4, 0], [from + 6.4, 2.9, 30]]), ...spread('car', [[from + 17, 0.8, 32]]), ...spread('marcher', [[from + 14, 0, 160], [from + 14.6, 1.6, 200]]), ...spread('lorry', [[from + 40, right - 0.6]])]);
    case 'slow_transport': return { ...base, look: 'ahead', aside: straight, clears: 2.4, ...slowTransport(movers, long) };
    // Works on the road at night
    default: return add([...cones, ...spread('worksSign', [[from - 8, right + 1.4]]), ...spread('barrier', [[from + 4, 0.6, 90], [from + 30, 0.6, 90]]), ...spread('digger', [[from + 16, 1.6, 150]]), ...spread('pit', [[from + 21, 0.6]]), ...spread('mast', [[from + 9, 3.6]]), ...spread('worker', [[from + 11, 0.2, 30], [from + 24, 1.6, 200], [from + 22, 2.6, 160]])], [], [
      { ahead: from + 4, side: 1.6, up: 1.35, colour: 'orange', phase: 0 }, { ahead: from + 4, side: -0.4, up: 1.35, colour: 'orange', phase: 0.5 }, { ahead: from + 30, side: 0.6, up: 1.35, colour: 'orange', phase: 0.25 }]);
  }
}
const known: ReadonlySet<string> = new Set(['burning_car', 'lost_load', 'fallen_tree', 'animals', 'burst_pipe', 'bridge_joint', 'night_works', 'demonstration', 'film_team', 'slow_transport']);

/** It drives on in front of everybody. */
function slowTransport(movers: Mover[], long: number): Pick<Layout, 'movers' | 'flashes'> {
  const all: Mover[] = [...movers, { prop: 'special', ahead: long + 17, side: -1, turn: 0, way: 'queue', order: 2 }, { prop: 'worksVan', ahead: long + 36, side: -0.4, turn: 0, way: 'queue', order: 3 }];
  return { movers: all, flashes: [0.55, -0.55].flatMap((across, i): Flash[] => [{ ahead: 1.2, side: across, up: 2.75, colour: 'orange', phase: i * 0.5, on: all.length - 1 }, { ahead: -12.6, side: across * 2.4, up: 2.1, colour: 'orange', phase: i * 0.5 + 0.2, on: all.length - 2 }]) };
}

/** Whoever has waited drives around the same place as the truck. */
export function around({ aside }: Pick<Layout, 'aside'>, start: number, ahead: number): number {
  return aside.side < 0 ? asideAt(aside, ahead) * Math.min(1, Math.max(0, (ahead - start) / 9)) : 0;
}

/** What time it is in a scene, in real seconds. */
export interface Clock {
  /** Since the truck has stopped, or below 0 before that. */
  since: number;
  /** Since the end of the stage, or null before it. */
  left: number | null;
  /** Until the service truck is there. Below 0, it is. */
  help: number;
  /** Until the end of the stage. */
  rest: number;
  /** Metres that the truck has gone since the stop. */
  gone: number;
}

const ease = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

/** The work of a crane: it takes a container from the stack to the ground beside it, and back. */
function craneAt(now: number): { across: number; up: number } {
  const t = (now / 15) % 2;
  const [part, isBack] = [t % 1, t >= 1];
  const [from, to] = isBack ? [[0.2, 0], [5.4, 2.5]] as const : [[5.4, 2.5], [0.2, 0]] as const;
  const way = ease((part - 0.34) / 0.36);
  const high = 5.4;
  return { across: from[0] + (to[0] - from[0]) * way, up: part < 0.5 ? from[1] + (high - from[1]) * ease((part - 0.08) / 0.26) : to[1] + (high - to[1]) * (1 - ease((part - 0.7) / 0.24)) };
}

export interface MoverPose { ahead: number; side: number; turn: number; size: number; /** Metres above the ground, and how much taller it is than its shape. */ up?: number; tall?: number }

/** Where something is that moves, and how large: it grows from nothing when it appears. */
export function moverAt({ way, order, ahead, side, turn }: Mover, { since, left, help, rest, gone: driven }: Clock, now: number, count: number): MoverPose {
  switch (way) {
    case 'queue': {
      // The first one drives off first.
      const t = left === null ? 0 : Math.max(0, left - (count - order) * 0.28);
      const gone = t < 9 ? 1.25 * t * t : 101 + 22.5 * (t - 9);
      return { ahead: ahead + gone, side, turn, size: gone > 420 ? 0 : 1 };
    }
    case 'behind': {
      // They come one after the other, and stay a little behind when the truck goes on.
      const t = Math.max(0, Math.min(1, (since - 1 - order * 1.7) / 6));
      const back = 130 * (1 - t) ** 2;
      return { ahead: ahead - back + 0.6 * Math.max(0, driven - 4 - order * 2), side, turn, size: since < 0 || t === 0 ? 0 : 1 };
    }
    case 'trolley': return { ahead, side: side + craneAt(now).across, turn, size: 1 };
    case 'container': return { ahead, side: side + craneAt(now).across, turn, size: 1, up: craneAt(now).up };
    case 'rope': { const { across, up } = craneAt(now); return { ahead, side: side + across, turn, size: 1, up: up + 2.5, tall: 9.9 - up - 2.5 }; }
    case 'pour': {
      // It stops from time to time, as when somebody looks how full the trailer is.
      const t = now % 14;
      return { ahead: ahead + 1.2 * Math.sin(now * 0.4), side, turn: now * 90, size: since < 3 || left !== null ? 0 : ease(t / 0.5) * ease((10 - t) / 0.7) * (0.92 + 0.08 * Math.sin(now * 17)), tall: 1 };
    }
    case 'spray': return { ahead, side, turn: now * 40, size: 1, tall: 0.86 + 0.1 * Math.sin(now * 2.3) + 0.05 * Math.sin(now * 9.1) };
    // The mechanic puts it there before he begins, and takes it away again.
    case 'placed': return { ahead, side, turn, size: left !== null ? 0 : ease((-help - 3 - order * 0.5) / 0.4) * ease((rest - 11 - order * 0.3) / 0.4) };
    case 'takesOver': {
      // It follows the slip road and stops behind the truck. When the truck goes on, it is still there.
      const coming = Math.max(0, Math.min(1, help / 11));
      const at = ahead - coming * coming * 170;
      const way = parkedAt(side);
      return { ahead: at, side: asideAt(way, at), turn: (-Math.atan(asideAt(way, at + 0.5) - asideAt(way, at - 0.5)) * 180) / Math.PI, size: help > 11 ? 0 : 1 };
    }
    case 'carries': {
      // From one truck to the other and back, and it turns round at both ends.
      const t = (Math.max(0, -help) / 22) % 1;
      const [there, back] = [ease(t / 0.4), ease((t - 0.5) / 0.4)];
      return { ahead: ahead - 22 * (there - back), side, turn: turn + 180 * (1 - ease((t - 0.4) / 0.1) + ease((t - 0.9) / 0.1)), size: ease((-help - 2) / 0.8) * ease((rest - 4) / 0.8) };
    }
    case 'aside': {
      const t = left === null ? 0 : ease((left - 0.12 * (order % 5)) / 2.6);
      // Everybody goes to the nearer edge of the road.
      const edge = side < -1.5 && order % 2 === 0 ? -7.5 - (order % 3) : 6.4 + (order % 4) * 1.3;
      const sway = left === null ? 0.35 * Math.sin(now * (0.4 + 0.07 * (order % 5)) + order * 1.9) : 0;
      return { ahead: ahead + sway, side: side + (edge - side) * t, turn: turn + (t > 0 && t < 1 ? (edge > side ? -90 : 90) - turn : 14 * sway), size: 1 };
    }
    case 'load': {
      // To the trailer and back, with a short stop at both ends.
      const t = ((since > 0 ? since : 0) / 9) % 1;
      const near = t < 0.4 ? ease(t / 0.4) : t < 0.5 ? 1 : t < 0.9 ? 1 - ease((t - 0.5) / 0.4) : 0;
      return { ahead: ahead + 1.6 * Math.sin(Math.floor(Math.max(0, since) / 9) * 2.1), side: side - 2.6 * near + 1, turn, size: 1 };
    }
    // Nobody sees how the driver couples them. In the middle of the time, everything is at its new place.
    case 'taken': return { ahead, side, turn, size: since < rest ? 1 : 0 };
    case 'left': return { ahead, side, turn, size: since < rest ? 0 : 1 };
    case 'sway': return { ahead, side, turn: turn + 28 * Math.sin(now * 0.45 + order), size: 1 };
  }
}

/** How bright a lamp is that flashes, from 0 to 1. */
export function flashAt({ colour, phase }: Pick<Flash, 'colour' | 'phase'>, now: number): number {
  if (colour === 'fire') return 0.6 + 0.4 * Math.sin(now * 13 + phase * 20) * Math.sin(now * 7.3 + phase * 9);
  const t = (now * (colour === 'blue' ? 1.6 : 1.1) + phase) % 1;
  return Math.max(0, Math.sin(t * Math.PI * 2)) ** 3;
}

/** The way of the truck beside its lane around a stop. */
export const sideAt = (layout: Pick<Layout, 'aside'> | null, ahead: number): number => (layout ? asideAt(layout.aside, ahead) : 0);
