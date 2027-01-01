import type { Line } from './api';
import { ordinal } from './stayWords';
import type { LinePart } from './way';

// What a carrier does in each part of its trip. An older server says nothing about it, and then only its times count.

/** After it has come, a server with phases still tells how it gets to its place and is unloaded. */
const isAfter = ({ phase }: LinePart): boolean => phase === 'taxiIn' || phase === 'unloading';
const onGround = new Set(['loading', 'boarding', 'ice', 'taxiOut', 'queue', 'taxiIn', 'unloading']);

export const partNow = (parts: readonly LinePart[], now: number): LinePart | undefined => parts.find((p) => p.startsAt <= now && now < p.endsAt);

/** When it is there, and its unloading begins. */
export function comesAt(parts: readonly LinePart[]): number {
  const i = parts.findLastIndex((p) => !isAfter(p));
  return parts[i]?.endsAt ?? Infinity;
}
export const hasCome = (parts: readonly LinePart[], now: number): boolean => now >= comesAt(parts);

/** Whether a plane is in the air. */
export function isInAir(parts: readonly LinePart[], now: number): boolean {
  const part = partNow(parts, now);
  return !!part && !hasCome(parts, now) && !onGround.has(part.phase ?? part.stay?.kind ?? '');
}

/** When it goes on from where it stands. The queue for the runway has one part for each step forward. */
export function goesOnAt(parts: readonly LinePart[], now: number): number | undefined {
  let i = parts.findIndex((p) => p.startsAt <= now && now < p.endsAt);
  const part = parts[i];
  if (!part) return undefined;
  while (part.phase && parts[i + 1]?.phase === part.phase && parts[i + 1]!.stay?.where === part.stay?.where) i++;
  return parts[i]!.endsAt;
}

/** In a few words, what it does now. Undefined if that is only to be on its way, and for an older server. */
export function phaseText(kind: Line['kind'], part: LinePart | undefined, { start, goal, hasLoads }: { start: string; goal: string; hasLoads: boolean }): string | undefined {
  switch (part?.phase) {
    case 'boarding':
    case 'loading': return hasLoads ? `Is loaded at ${start}` : `Gets ready at ${start}`;
    case 'taxiOut': return 'Drives to the runway';
    case 'queue': return part.before === undefined ? undefined : `${ordinal(part.before + 1)} in line for the take-off`;
    case 'takeOff': return `Takes off at ${start}`;
    case 'climb': return `Climbs, on its way to ${goal}`;
    case 'descent': return `Comes down to ${goal}`;
    case 'approach': return `Will land soon at ${goal}`;
    case 'landing': return `Lands at ${goal}`;
    case 'taxiIn': return `Drives to its place at ${goal}`;
    case 'unloading': return `Is unloaded at ${goal}`;
    case 'anchor': return kind === 'boat' ? 'Lies at anchor for the night' : undefined;
    default: return undefined;
  }
}
