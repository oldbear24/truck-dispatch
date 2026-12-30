import type { Quote, StopPlan, Trip } from '../api';
import { clock, plural } from '../format';

/**
 * Whoever stops a truck shortly after it left has only looked at the loads of its goal. For some days, its company sees the loads
 * of its goals only so long after it leaves, in the game.
 */
const lookAfter = 30 * 60_000;
const day = 24 * 3_600_000;

const lateText = (minutes: number) => `you see the loads of its goal about ${plural(minutes, 'minute')} after it leaves.`;

/** Before the player says yes to such a stop. */
export const stopsEarlyText = ({ until, minutes }: NonNullable<StopPlan['looksLater']>, now: number) => `It has only just left. For the next ${plural(Math.max(1, Math.round((until - now) / day)), 'day')}, ${lateText(minutes)}`;

/** At a vehicle that has done it. */
export const looksLaterText = (until: number, speed: number) => `Until ${clock(until)}, ${lateText(Math.ceil(lookAfter / speed / 60_000))}`;

/** For a trip that is planned or runs already. Null if the player sees the loads there without waiting. */
export const marketText = ({ marketAt, arrivesAt }: Pick<Quote | Trip, 'marketAt' | 'arrivesAt'>, now: number) => (marketAt == null || marketAt <= now ? null
  : `You see the loads of its goal ${marketAt >= arrivesAt ? 'when it arrives there' : `from ${clock(marketAt)}`}, because you stopped it too soon the last time.`);
