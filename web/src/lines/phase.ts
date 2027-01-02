import type { CarrierTrip, Line } from './api';
import { ordinal, whyItStands } from './stayWords';
import type { LinePart } from './way';
import { stopName } from './words';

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
  return !!part && !hasCome(parts, now) && !onGround.has(part.phase || part.stay?.kind || '');
}

const stands = (p: LinePart | undefined): boolean => !!p && (!!p.stay || p.phase === 'anchor');
/** When it really moves on. The queue has one part for each step forward, and a night at anchor can lie in the middle of another wait. */
export function goesOnAt(parts: readonly LinePart[], now: number): number | undefined {
  let i = parts.findIndex((p) => p.startsAt <= now && now < p.endsAt);
  const part = parts[i];
  if (!part) return undefined;
  while (part.phase && stands(part) && stands(parts[i + 1])) i++;
  return parts[i]!.endsAt;
}

/** In a few words, what it does now. Undefined if that is only to be on its way, and for an older server. */
export function phaseText(kind: Line['kind'], part: LinePart | undefined, { start, goal, hasLoads }: { start: string; goal: string; hasLoads: boolean }): string | undefined {
  switch (part?.phase) {
    case 'boarding':
    case 'loading': return hasLoads ? `Is loaded at ${start}` : `Gets ready at ${start}`;
    case 'taxiOut': return 'Drives to the runway';
    case 'landsFirst': return 'Lands first, because of the engine fire';
    case 'queue': return part.before === undefined || part.stay?.by?.landsFirst ? undefined : `${ordinal(part.before + 1)} in line for the take-off`;
    case 'takeOff': return `Takes off at ${start}`;
    case 'climb': return `Climbs, on its way to ${goal}`;
    case 'descent': return `Comes down to ${goal}`;
    case 'approach': return `Will land soon at ${goal}`;
    case 'landing': return `Lands at ${goal}`;
    case 'taxiIn': return `Drives to its place at ${goal}`;
    case 'unloading': return `Is unloaded at ${goal}`;
    case 'shallow': return 'Waits in low water, and a second boat takes some loads';
    case 'pilot': return 'Goes through the narrow water with a pilot';
    case 'slowInStorm': return 'Goes slowly through the storm';
    case 'inIce': return 'Goes through thin ice';
    case 'behindBreaker': return 'Follows the icebreaker';
    case 'anchor': return kind === 'boat' ? 'Lies at anchor for the night' : undefined;
    // One that the page does not know yet: the lists say that it is on its way
    default: return undefined;
  }
}

/** The same for a whole trip, with the reason for a wait. These words are everywhere: in the lists, on its page, on the board and in the ride. */
export function doesNow(line: Line, trip: CarrierTrip, now: number): string | undefined {
  let part = partNow(trip.parts, now);
  // Until it is on the ground, that says more than its approach
  if (part && (part.phase === 'approach' || part.phase === 'landing')) part = trip.parts.find((p) => p.phase === 'landsFirst') ?? part;
  return phaseText(line.kind, part, { start: stopName(line, trip.from), goal: stopName(line, trip.endsAt ?? trip.to), hasLoads: trip.loads.length > 0 }) ?? (part?.stay ? whyItStands(part.stay) : undefined);
}
