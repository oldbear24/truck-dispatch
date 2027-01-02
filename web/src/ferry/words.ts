import type { TrailerKind } from '../api';
import { clock, duration, money } from '../format';
import type { LngLat } from '../map/style';
import { kindText } from '../trailers/words';
import { endsOf, type FerryTrip, type LegSea } from './ferries';

/** "the ferry to Helsinki" */
export const toward = (sea: Pick<LegSea, 'ferry' | 'from'> | null | undefined): string => { const ends = sea && endsOf(sea); return ends ? `the ferry to ${ends.to}` : 'the ferry'; };

/** What a vehicle is going to do, does, or has done with a ferry. */
export type Phase = 'before' | 'atSea' | 'over';
export const phaseOf = ({ leavesAt, landsAt }: Pick<FerryTrip, 'leavesAt' | 'landsAt'>, now: number): Phase => (now < leavesAt ? 'before' : now < landsAt ? 'atSea' : 'over');

/** Less than this is soon gone, with a jam or a flat tyre. Two hours on the clock of the game. */
export const littleInHand = 30 * 60_000;
/** A missed ferry matters if the customer pays less then, or if the trip loses money. With little time in hand, it is a real danger. */
export function riskOf({ inHandMs, missed }: Pick<FerryTrip, 'inHandMs' | 'missed'>, income: number, profit: number): 'none' | 'some' | 'high' {
  if (!missed || !(missed.income < income || (missed.profit < 0 && profit >= 0))) return 'none';
  return inHandMs !== null && inHandMs < littleInHand ? 'high' : 'some';
}

/** What it costs to come too late: "the customer pays €450 less, and the trip loses €80". Null if it costs nothing. */
export function missedCost({ missed }: Pick<FerryTrip, 'missed'>, income: number, profit: number): string | null {
  if (!missed) return null;
  const less = income - missed.income;
  const parts = [less > 0 && `the customer pays ${money(less)} less`, missed.profit < 0 && profit >= 0 && `the trip loses ${money(-missed.profit)}`].filter(Boolean);
  return parts.length ? parts.join(', and ') : null;
}

/** When it goes and how much time is in hand. */
export function timesText(f: FerryTrip, now: number, isOver = false): string {
  const phase = isOver ? 'over' : phaseOf(f, now);
  const long = duration(f.landsAt - f.leavesAt);
  if (phase === 'over') return `It was at sea for ${long}, until ${clock(f.landsAt)}.`;
  if (phase === 'atSea') return `It is at sea until ${clock(f.landsAt)}, for ${duration(f.landsAt - now)} more.`;
  return `It leaves at ${clock(f.leavesAt)} and lands at ${clock(f.landsAt)}, after ${long} at sea.`;
}
/** Who is in the port already gets this ferry. A plan that begins beside the port says so only when the vehicle has really left. */
export function handText({ inHandMs, inPortAt }: Pick<FerryTrip, 'inHandMs' | 'inPortAt'>, now: number, isPlan = false): string | null {
  if (!isPlan && now >= inPortAt) return 'It is in the port already, and waits for it.';
  if (inHandMs === null) return null;
  return inHandMs < littleInHand ? `There are only ${duration(inHandMs)} in hand before the port closes.` : `There are ${duration(inHandMs)} in hand before the port closes.`;
}
/** What happens if it comes too late for it. Null if nobody knows that, as for a trip that runs already. */
export function missedText(f: FerryTrip, income: number, profit: number, hasLoad: boolean): string | null {
  if (!f.missed) return null;
  const cost = missedCost(f, income, profit);
  return `If it misses this ferry, the next one leaves at ${clock(f.missed.leavesAt)}. Then it arrives at ${clock(f.missed.arrivesAt)}${cost ? `, and ${cost}` : hasLoad ? ', and the load is still in time' : ''}.`;
}
/** For a trip that should have been on an earlier one. */
export const plannedText = ({ planned }: Pick<FerryTrip, 'planned'>, isOnBoard = false): string | null =>
  (planned === null || planned === undefined ? null : isOnBoard ? `It missed the ferry at ${clock(planned)}, and took the next one.` : `It misses the ferry at ${clock(planned)}, and takes the next one.`);

/** For a special trailer, there is about one load over the sea at a time on each side, and somebody else can be quicker. So whoever goes away with one may wait for the way home. */
export const trailerWarning = (kind: TrailerKind | null | undefined): string | null =>
  (!kind || kind === 'curtain' ? null : `Only few loads come back over the sea for a ${kindText(kind)}, and the next one can be in another city. It may have to wait, or come home empty and pay the ferry again.`);

/** Beside the button that sends a vehicle, and only if the danger is real. */
export function ferryWarnings({ ferries, income, profit }: { ferries?: FerryTrip[] | null; income: number; profit: number }): string[] {
  return (ferries ?? []).filter((f) => riskOf(f, income, profit) === 'high').map((f) => `There are only ${duration(f.inHandMs!)} in hand for the ferry. If it misses it, ${missedCost(f, income, profit)}.`);
}

/** The course of a ship in degrees from north, for its sign. */
export const courseOf = ([lonA, latA]: LngLat, [lonB, latB]: LngLat): number => (Math.atan2((lonB - lonA) * Math.cos((latA * Math.PI) / 180), latB - latA) * 180) / Math.PI;
