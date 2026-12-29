// What makes a trip longer than its road: stops away from it, another road around trouble, waiting and repairs.
import type { Leg, Segment } from '../api';
import { duration, kilometres } from '../format';
import { listText } from '../names';
import { brokenText, waitsText } from './causes';
import { stopText } from './stops';

export interface Way { legs: Leg[]; segments?: Segment[]; meters: number }

/** One time that the vehicle leaves its road. */
interface Aside {
  /** Such as "for a break at Autohof Nossen". */
  why: string;
  /** Real time. */
  takes: number;
}

/**
 * The detours of a trip. The time counts only what comes on top of the road that is skipped.
 * @param speed Game time per real time, because the driving time on a road is in the game.
 */
function asidesOf(segments: Segment[], speed: number): Aside[] {
  const list: Aside[] = [];
  /** The leg on which the vehicle is away from its road now. */
  let away: number | null = null;
  segments.forEach((s, i) => {
    if (s.kind !== 'drive') return;
    if (s.detour == null) {
      away = null;
      return;
    }
    if (away !== s.leg) {
      away = s.leg;
      const isMain = (d: Segment) => d.kind === 'drive' && d.detour == null && d.leg === s.leg;
      const stand = segments.slice(i).find((d) => d.kind === 'break' || d.kind === 'rest');
      const [before, after] = [segments.slice(0, i).findLast(isMain), segments.slice(i).find(isMain)];
      const skipped = after ? (after.driveFrom - (before?.driveTo ?? 0)) / speed : 0;
      list.push({ why: s.stop ? `for a ${stand?.kind === 'rest' ? 'daily rest' : 'break'} at ${stopText(s.stop)}` : s.cause === 'weight_check' ? 'to go around the police check' : 'to drive around trouble', takes: -skipped });
    }
    list.at(-1)!.takes += s.endsAt - s.startsAt;
  });
  return list;
}

/** Why and by how much the way is longer than the road, or null if it is not. */
export function detourText({ legs, segments = [], meters }: Way, speed: number, isOver = false): string | null {
  const asides = asidesOf(segments, speed);
  if (!asides.length) return null;
  const more = meters - legs.reduce((sum, l) => sum + l.meters, 0);
  const takes = Math.max(0, asides.reduce((sum, a) => sum + a.takes, 0));
  const costs = [more >= 500 && kilometres(more), duration(takes)].filter(Boolean).join(' and ');
  return `The driver ${isOver ? 'left' : 'leaves'} the road ${listText(asides.map((a) => a.why))}. That ${isOver ? 'was' : 'is'} ${costs} more.`;
}

/** Each time that the vehicle waits or is repaired, with the reason. */
export function delayTexts({ segments = [] }: Pick<Way, 'segments'>, isOver = false): string[] {
  // A stage can be split where the plan was changed.
  const stands: { kind: string; cause: string | null; takes: number; endsAt: number }[] = [];
  for (const { kind, cause = null, startsAt, endsAt } of segments) {
    if (kind !== 'wait' && kind !== 'repair' && kind !== 'check' && kind !== 'unload_rest') continue;
    const last = stands.at(-1);
    if (last && last.kind === kind && last.cause === cause && last.endsAt === startsAt) Object.assign(last, { endsAt, takes: last.takes + endsAt - startsAt });
    else stands.push({ kind, cause, takes: endsAt - startsAt, endsAt });
  }
  return stands.map((s) => (s.kind !== 'repair'
    ? `${isOver ? 'Waited' : 'Waits'} ${duration(s.takes)} ${waitsText(s.kind === 'check' ? 'weight_check' : s.kind === 'unload_rest' ? 'too_heavy' : s.cause)}.`
    : `${isOver ? 'Stood' : 'Stands'} ${duration(s.takes)} with ${brokenText(s.cause)}.`));
}
