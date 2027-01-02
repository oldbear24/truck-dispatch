import type { Dispatcher, Rules, Truck } from '../api';
import { endOf, stepsOf } from '../fleet';
import { clock, duration, kilometres, perKm } from '../format';
import { type Names, standsAt, tripEnds } from '../names';
import { isWithoutDriver } from '../people/crew';
import { stopText } from '../road/stops';
import { loadText } from '../text';
import { heavyText } from '../trailers/words';
import type { Block } from './blocks';

/** A trip on the board for somebody who does not see it, or whose block is too narrow for words. */
export function blockText({ id, load, startsAt, endsAt, lateBy, byDispatcher, delays, refuel }: Block, names: Names): string {
  const goal = tripEnds(names, load).to.name;
  return [
    id === 'now' ? `Now to ${goal}` : load.cargo === null ? `Then empty to ${goal}` : `Next load to ${goal}`,
    loadText(load), `${clock(startsAt)} to ${clock(endsAt)}`,
    lateBy > 0 && `${duration(lateBy)} late`,
    load.tooHeavy && heavyText(load.tooHeavy),
    byDispatcher && 'booked by the dispatcher',
    refuel && `fills up at ${refuel.stop ? stopText(refuel.stop) : refuel.isOwn ? 'your fuel station' : 'the station in the city'}`,
    ...delays.map((d) => d.charAt(0).toLowerCase() + d.slice(1, -1)),
  ].filter(Boolean).join(', ');
}

/** What a vehicle does after everything that is planned, and from when on. */
export function freeText(truck: Truck, names: Names, now: number): { at: number; text: string; isBad: boolean } {
  const { city, place, at } = endOf(truck);
  const last = stepsOf(truck).at(-1) ?? truck.trip;
  if (!last && truck.at) return { at: now, text: `Stands on the road, at ${stopText(truck.at.stop)}`, isBad: true };
  const spot = last ? tripEnds(names, last).to.at : standsAt(names, city!, place).at;
  if (last) return { at, text: `Waits ${spot} from ${clock(at)}`, isBad: false };
  if (isWithoutDriver(truck)) return { at: now, text: `Nobody drives it. It waits ${spot}`, isBad: true };
  const readyAt = Math.max(truck.driver?.readyAt ?? 0, truck.own?.busy?.until ?? 0);
  return { at: now, text: readyAt > now ? `Waits ${spot}, ready from ${clock(readyAt)}` : `Ready ${spot}`, isBad: false };
}

/** What the dispatcher does with a truck: in one or two words, and in full. */
export interface PlanState { short: string; text: string; isBad: boolean }

/** Null for a truck that the player plans, and while nobody has the job. */
export function planState(truck: Truck, person: Dispatcher['person'], now: number): PlanState | null {
  const { own, trailer } = truck;
  const next = stepsOf(truck)[0];
  if (!own?.isPlanned || !person) return null;
  const { name, state } = person;
  const until = own.planPausedUntil ?? 0;
  if (state === 'unpaid') return { short: 'Not paid', text: `${name} does not plan until the wage is paid.`, isBad: true };
  if (state === 'waits') return { short: 'Waits', text: `${name} has stopped booking while you were away.`, isBad: true };
  if (until > now) return { short: 'Paused', text: `You cancelled a load, so ${name} leaves this truck to you until ${clock(until)}.`, isBad: false };
  if (next) return { short: 'Planned', text: next.byDispatcher ? `${name} has booked the next load.` : `The next ${next.kind} is yours. After it has started, ` + `${name} looks for another one.`, isBad: false };
  if (own.planNote === 'noLoad') return { short: 'No load fits', text: trailer === undefined || trailer === 'curtain' ? 'No load in sight fits your two rules.' : trailer === null ? 'It has no trailer, and the dispatcher never fetches one.' : 'No load in sight fits your two rules and its trailer.', isBad: true };
  return { short: 'Planned', text: `${name} looks for a next load.`, isBad: false };
}

/** The values of the two rules. */
export const ruleText: Record<'minPerKm' | 'maxEmptyKm', (value: number) => string> = {
  minPerKm: (v) => (v === 0 ? 'Any pay' : perKm(v)),
  maxEmptyKm: (v) => (v === 0 ? 'Never' : kilometres(v * 1000)),
};

export const isSameRules = (a: Rules, b: Rules) => a.minPerKm === b.minPerKm && a.maxEmptyKm === b.maxEmptyKm && (a.overSea ?? false) === (b.overSea ?? false);
