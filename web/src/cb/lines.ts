import type { Cb, CbLine } from './api';

/** On: with a crackle. Quiet: only the words. Off: nobody even asks. */
export type Listening = 'on' | 'quiet' | 'off';
/** No page makes a noise by itself, so it begins without one. */
export const listeningIn = (kept: string | null): Listening => (kept === 'on' || kept === 'off' ? kept : 'quiet');

/** So long a line stays if nothing new pushes it out, in milliseconds. Slow readers need some time. */
export const staysFor = 30_000;
/** So many at most. On a phone, more would cover the vehicle, above all in a ride along. */
export const mostFor = (isPhone: boolean, isRide: boolean): number => (!isPhone ? 3 : isRide ? 1 : 2);

/** What one can read now, the oldest first. */
export const linesAt = (lines: readonly CbLine[], now: number, { hasPlayers, count }: { /** The player wants to read other players. */ hasPlayers: boolean; count: number }): CbLine[] =>
  lines.filter((l) => l.at <= now && now - l.at < staysFor && (hasPlayers || l.from.kind !== 'company')).slice(-count);

/** Seconds until the company can talk again, or 0. */
export const waitOf = (sayAt: number | null, now: number): number => (sayAt === null ? 0 : Math.max(0, Math.ceil((sayAt - now) / 1000)));

/** How long the page waits before it asks again. Never too short, also if the clock jumps, and never for ever. Null: it does not ask by itself. */
export const pauseUntil = (nextAt: number | null, now: number): number | null => (nextAt === null ? null : Math.min(60_000, Math.max(5_000, nextAt - now)));

/** What belongs to another vehicle is not shown, not even for a moment. */
export const answerFor = (state: { vehicle: number; cb: Cb } | null, vehicle: number): Cb | null => (state?.vehicle === vehicle ? state.cb : null);
