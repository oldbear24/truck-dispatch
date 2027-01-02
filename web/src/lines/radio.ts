import type { Emergency, Line } from './api';
import { placeOf, runwaysOf } from './ground';
import { ordinalNumber } from './stayWords';
import { type Talk, talks, type Topic, type Voice } from './radioWords';
import type { LinePart } from './way';

// What one hears on the radio in a ride. All of it follows from the parts of a trip, so nobody ever says something that is not so.

export interface Said { at: number; /** Who speaks, such as "Tower". */ from: string; isCrew: boolean; text: string }
export interface OnAir {
  kind: Line['kind'];
  /** How it is called, such as "Plane 4" or "Bruno". */
  me: string;
  parts: readonly LinePart[];
  /** The names of its first and its last stop. One is missing for a plane of others. */
  start: string | undefined;
  goal: string | undefined;
  /** The airports where it takes off and lands, for the names of their runways. */
  from?: string;
  to?: string;
  /** The line whose runways it uses, if two of them share an airport. */
  line?: string;
  /** False for a train with people, which needs no crane. */
  hasFreight?: boolean;
  hold?: { kind: string; since: number } | null;
  emergency?: Pick<Emergency, 'kind' | 'at'> | null;
  /** Something that stays the same for this trip, so that it always hears the same words. */
  seed: string;
}

/** In real milliseconds: an answer comes so long after the call, one stays to read so long, and there is at least so much silence before the next call. */
export const [answersIn, staysFor, silence] = [3000, 6500, 5000] as const;

const names: Record<Exclude<Voice, 'crew'>, string> = { tower: 'Tower', box: 'Signal box', lock: 'Lock', port: 'Port', skipper: 'Another skipper' };
/** What the crew says itself is heard by these. */
const hearsCrew = { plane: 'Tower', train: 'Signal box', boat: 'Port', ship: 'Port' } as const;
const trains: Record<string, string> = { passenger: 'A passenger train', freight: 'A freight train' };
/** Always the same number for the same words, from 0 up. */
export const luckOf = (seed: string): number => { let n = 2166136261; for (const c of seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619); return n >>> 0; };
const upper = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

interface Call { at: number; topic: Topic; with?: Record<string, string | undefined>; /** It is said even if somebody has just spoken. */ isUrgent?: boolean }

/** The calls of a trip, in their order. */
function callsOf({ kind, parts, start, goal, from, to, line, hasFreight = true, hold, emergency }: OnAir): Call[] {
  const calls: Call[] = [];
  const nameOfRunway = (stop: string | undefined, id?: string) => (id ? placeOf(id)?.name : stop && runwaysOf(stop, line).find((r) => r.isUsual)?.name);
  const usualOf = (stop: string | undefined) => (stop ? runwaysOf(stop, line).find((r) => r.isUsual)?.id : undefined);
  // Which runway it uses stands at the parts in the air, before or after the ground.
  const outBy = parts.find((p) => (p.phase === 'takeOff' || p.phase === 'climb') && p.off?.runway)?.off?.runway;
  const inBy = parts.findLast((p) => (p.phase === 'landing' || p.phase === 'approach') && p.off?.runway)?.off?.runway;
  const [runwayOut, runwayIn] = [nameOfRunway(from, outBy), nameOfRunway(to, inBy)];
  let hasLand = false;
  parts.forEach((p, i) => {
    const before = parts[i - 1];
    const isNew = before?.phase !== p.phase || before?.stay?.kind !== p.stay?.kind || before?.stay?.where !== p.stay?.where;
    const say = (topic: Topic, more: Record<string, string | undefined> = {}, isUrgent = false) => calls.push({ at: p.startsAt, topic, with: { place: p.stay?.where || undefined, ...more }, isUrgent });
    const why = p.stay?.kind ?? p.phase;
    if (kind === 'plane') {
      if (p.stay?.by?.landsFirst) { if (isNew) say('fireFirst', {}, true); return; }
      if (p.phase === 'landsFirst') { if (isNew) say('landFirst', {}, true); return; }
      if (why === 'ice') { if (isNew) say('ice'); }
      // A queue has one part for each step, and its number is another one each time.
      else if (why === 'queue') { if (p.before === 0) { if (before?.before !== 0) say('queueNext', { runway: runwayOut }); } else if (p.before !== undefined && p.before !== before?.before) say('queue', { number: ordinalNumber(p.before + 1) }); }
      else if (why === 'holding') { if (isNew) say('circle'); }
      else if (!isNew) return;
      else if (p.phase === 'taxiOut' && before?.stay?.kind !== 'queue') say(outBy && outBy !== usualOf(from) ? 'taxiOther' : 'taxi', { runway: runwayOut });
      else if (p.phase === 'takeOff') say('takeOff', { runway: runwayOut }, true);
      else if (p.phase === 'climb') say('climb');
      else if (p.phase === 'descent') say('descent', { place: goal });
      else if (p.phase === 'approach' && !hasLand && !parts.slice(i + 1).some((x) => x.stay?.kind === 'holding')) { hasLand = true; say(inBy && inBy !== usualOf(to) ? 'landOther' : 'land', { runway: runwayIn }, true); }
      else if (p.phase === 'taxiIn') say('taxiIn', { place: goal });
      return;
    }
    if (!isNew) return;
    const moves = !p.stay && (p.phase === 'drive' || p.phase === '');
    if (kind === 'train') {
      if (why === 'passing') say('side', { who: trains[p.stay?.by?.kind ?? ''] ?? (p.stay?.by?.isPlayer ? 'A train of another company' : 'A faster train') });
      else if (why === 'ahead') say('behind', { who: trains[p.stay?.by?.kind ?? ''] ?? (p.stay?.by?.isPlayer ? 'A train of another company' : 'Another train') });
      else if (why === 'signal' || why === 'track') say('signal');
      else if (why === 'works' || why === 'snow') say(why);
      else if (why === 'unloading') { if (hasFreight) say('trainIn', { place: goal }); }
      else if (moves && before?.phase === 'loading') say('go', {}, true);
      else if (moves && before?.stay) say('goOn');
      return;
    }
    if (kind === 'ship') {
      if (why === 'oncoming') say('shipFirst', { who: p.stay?.by?.kind === 'ferry' ? 'the ferry' : p.stay?.by?.isPlayer ? 'a ship of another company' : 'another ship' });
      else if (why === 'berth' || why === 'seaStorm' || why === 'icebreaker' || why === 'behindBreaker') say(why);
      else if (why === 'pilot' && before?.phase === 'loading') say('shipSail', {}, true);
      else if (why === 'pilot' && before) say('shipIn', { place: goal });
      else if (moves && before?.phase === 'loading') say('shipSail', {}, true);
      else if (moves && before?.phase === 'pilot') say('openSea');
      return;
    }
    if (why === 'oncoming') say('bend');
    else if (why === 'bridge' || why === 'lockQueue' || why === 'chamber' || why === 'lock' || why === 'berth') say(why);
    else if (why === 'shallow') say('shallow');
    else if (why === 'anchor') say('night');
    else if (why === 'unloading') say('boatIn', { place: goal });
    else if (moves && before?.phase === 'loading') say('sail', {}, true);
    else if (moves && before?.phase === 'anchor') say('morning');
    else if (moves && before?.stay?.kind === 'oncoming') say('bendFree');
    else if (moves && (before?.stay?.kind === 'chamber' || before?.stay?.kind === 'lock')) say('chamberOut');
  });
  const waits = hold && { fog: 'fog', storm: 'storm', snow: 'plough', broken: 'broken' }[hold.kind] as Topic | undefined;
  if (waits) calls.push({ at: hold.since, topic: waits, with: { place: goal ?? start }, isUrgent: true });
  if (emergency && (emergency.kind === 'engineFire' || emergency.kind === 'locomotive' || emergency.kind === 'engineTrouble' || emergency.kind === 'shipEngine' || emergency.kind === 'looseLoad' || emergency.kind === 'illPerson')) calls.push({ at: emergency.at, topic: emergency.kind, isUrgent: true });
  return calls.sort((a, b) => a.at - b.at);
}

/** The words without a gap: one that needs a name that nobody knows is not used. */
function wordsOf(all: readonly string[], known: Record<string, string | undefined>, luck: number): string | undefined {
  const good = all.filter((text) => [...text.matchAll(/\{(\w+)\}/g)].every(([, name]) => known[name!] !== undefined));
  return good.length ? upper(good[luck % good.length]!.replace(/\{(\w+)\}/g, (_, name: string) => known[name]!)) : undefined;
}

/** Everything that is said on a trip. Calls that come too soon after another one are left out, because nobody talks all the time. */
export function radioOf(on: OnAir): Said[] {
  const list: Said[] = [];
  let quietFrom = -Infinity;
  const calls = callsOf(on);
  calls.forEach((call, i) => {
    if (call.at < quietFrom && !call.isUrgent) return;
    const talk: Talk = talks[call.topic];
    const luck = luckOf(`${on.seed} ${call.topic} ${Math.round(call.at / 1000)}`);
    const known = { me: on.me, ...call.with };
    const text = wordsOf(talk.says, known, luck);
    if (!text) return;
    const isCrew = talk.voice === 'crew';
    const from = talk.voice === 'crew' ? on.me : names[talk.voice];
    while (list.length && list.at(-1)!.at >= call.at) list.pop(); // an urgent call cuts an answer short
    list.push({ at: call.at, from, isCrew, text });
    quietFrom = call.at + staysFor + silence;
    const answer = talk.answer && wordsOf(talk.answer, known, luck >>> 8);
    // Not if something else happens before anybody could read it
    if (!answer || (calls[i + 1]?.at ?? Infinity) < call.at + answersIn + 1500) return;
    list.push({ at: call.at + answersIn, from: isCrew ? hearsCrew[on.kind] : on.me, isCrew: !isCrew, text: answer });
    quietFrom = call.at + answersIn + staysFor + silence;
  });
  return list;
}
/** What one still hears or reads at a moment: the last call, and its answer. */
export function heardNow(list: readonly Said[], now: number): Said[] {
  const last = list.findLast((s) => s.at <= now);
  if (!last || now >= last.at + staysFor) return [];
  const i = list.indexOf(last);
  const call = list[i - 1];
  return call && last.at - call.at === answersIn ? [call, last] : [last];
}
