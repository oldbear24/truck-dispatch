import { craneHeight, highOf, type PlotView, scaffoldOf } from './plots';
import { plotSize } from './plan';

// What happens on a building site, as plain numbers. Everything is measured from the middle of its plot.

export interface Working extends PlotView { kind: NonNullable<PlotView['kind']>; site: NonNullable<PlotView['site']> }

export interface CranePose {
  /** Turn of the arm in degrees. At 0 it points to the left, along the plot. */
  turn: number;
  /** Metres from the tower to the cable, and from the arm down to the hook. */
  reach: number;
  cable: number;
  hasLoad: boolean;
}
export interface WorkerPose { x: number; y: number; z: number; turn: number; nod: number }

const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Seconds: down, a short wait, up, and slowly around. The same again at the other end. */
const [down, wait, around] = [3, 2, 7];
const half = 2 * down + wait + around;
/** After this time, everything on a site is again where it was. */
export const round = 2 * half;

/** Over what lies on the ground in front, and over the building. */
const pick = { turn: 60, reach: 7.3 };
const drop = { turn: 4, reach: 8.2 };

/** The crane takes something from the ground and puts it on the building, again and again. */
export function craneAt(plot: Working, seconds: number): CranePose {
  const t = seconds % round;
  const isThere = t >= half;
  const [from, to] = isThere ? [drop, pick] : [pick, drop];
  const top = craneHeight(plot.kind, plot.site.level);
  const [high, low] = [1.4, top - (isThere ? highOf(plot) + 1.9 : 2.1)];
  const s = t % half;
  const share = ease(Math.max(0, Math.min(1, (s - 2 * down - wait) / around)));
  const depth = s < down ? ease(s / down) : s < down + wait ? 1 : 1 - ease(Math.min(1, (s - down - wait) / down));
  return { turn: mix(from.turn, to.turn, share), reach: mix(from.reach, to.reach, share), cable: Math.max(high, mix(high, low, depth)), hasLoad: t > down + 1 && t < half + down + 1 };
}

/** The digger scoops in the pit and turns a little, in degrees. */
export const diggerTurn = (seconds: number): number => -10 + 26 * Math.sin((seconds / round) * Math.PI * 6);

/** Walks between two points, and stands still for a moment at both ends. */
export function strollAt([x1, x2]: readonly [number, number], y: number, z: number, seconds: number, every: number, delay = 0): WorkerPose {
  const t = ((seconds + delay) % every) / every;
  const isBack = t >= 0.5;
  const share = Math.min(1, (t % 0.5) / 0.36);
  const isWalking = share < 1;
  const step = isWalking ? Math.abs(Math.sin(seconds * 7)) : 0;
  return { x: isBack ? mix(x2, x1, share) : mix(x1, x2, share), y: y + 0.05 * step, z, turn: isWalking ? (isBack ? 180 : 0) : 90, nod: 0 };
}

/** The roller goes up and down on the new land: metres along Z, and where it looks. */
export function rollerAt(from: number, to: number, seconds: number): { z: number; turn: number } {
  const t = (seconds / 26) % 1;
  const share = t < 0.5 ? t * 2 : 2 - t * 2;
  // It does not turn around, like a real one.
  return { z: mix(from, to, ease(share)), turn: 90 };
}

export const helmets = ['#ffd23f', '#f4f6f7', '#ffd23f'];

/** One walks in front, one works on the scaffold or beside the pit, and one hammers. */
export function workersAt(plot: Working, seconds: number): WorkerPose[] {
  const scaffold = scaffoldOf(plot);
  const front = plotSize.depth / 2 - 0.75;
  const onDeck = (deck: number, delay: number) => strollAt([-4.9, -1], scaffold!.decks.at(deck)!, scaffold!.z + 0.5, seconds, round / 2, delay);
  const hammering = { x: 5.5, y: 0.05, z: front, turn: 200, nod: -14 * Math.max(0, Math.sin(seconds * 6)) };
  return [
    strollAt([plot.level ? -0.4 : -3.6, 2.9], 0.05, front, seconds, round / 2),
    scaffold ? onDeck(-1, 5) : { x: -0.2, y: 0.08, z: -1 + Math.sin(seconds * 0.3), turn: 90, nod: -12 * Math.abs(Math.sin(seconds * 2.4)) },
    scaffold && scaffold.decks.length > 2 ? onDeck(0, 11) : hammering,
  ];
}
