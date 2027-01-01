import type { DraftStep, DraftStepView, Quote, StepTime, Truck } from '../api';
import { stepsOf } from '../fleet';
import { clock, duration, money } from '../format';
import { endsBetween, listText, type Names, tripEnds } from '../names';
import { isAnytime } from '../panels/Money';

const veryLong = 30 * 24 * 3_600_000;
/** How sure it is that a load arrives in time. */
export const spareText = ({ spareMs }: Pick<StepTime, 'spareMs'>): string => (spareMs < 0 ? `${duration(-spareMs)} late` : spareMs > veryLong ? 'No hurry' : `${duration(spareMs)} to spare`);

/** "Fri 03:46 to 04:27". The day stands there once. */
export function spanText(from: number, to: number): string {
  const isSameDay = new Date(from).toDateString() === new Date(to).toDateString();
  return `${clock(from)} to ${isSameDay ? clock(to).split(' ').at(-1) : clock(to)}`;
}

/** Until when the customer waits. Some loads have no hurry at all. */
export const dueText = (dueAt: number): string => (isAnytime(dueAt, Date.now()) ? 'No hurry' : `Deliver by ${clock(dueAt)}`);

/** Why a load is late, in one sentence. Steps count from 1 on the page. */
export function reasonText({ reason }: Pick<StepTime, 'reason'>): string | null {
  if (!reason) return null;
  const [took, step] = [duration(reason.ms), `step ${(reason.step ?? 0) + 1}`];
  switch (reason.what) {
    case 'trip': return `Mostly because the trip that it is on now still takes ${took}.`;
    case 'before': return `Mostly because of ${step}, which takes ${took}.`;
    case 'pause': return `Mostly because of the rest before ${step}, which takes ${took}.`;
    case 'empty': return `Mostly because of the empty drive to the load, which takes ${took}.`;
    case 'rests': return `Mostly because the driver has to rest for ${took} on the way.`;
    case 'breaks': return `Mostly because of the breaks of the driver, ${took} together.`;
    case 'loading': return `Mostly because of loading and unloading, which take ${took}.`;
    case 'workshop': return `Mostly because of the workshop, which takes ${took}.`;
    case 'other': return `Mostly because of fuel, the trailer and other stops, ${took} together.`;
    case 'road': return `The road is too long: ${took} of driving. No vehicle can bring it in time.`;
  }
}

/** Where a planned trip goes. */
export const planGoal = (names: Names, plan: Pick<Quote, 'from' | 'to' | 'legs'>) => tripEnds(names, plan).to;

/** The name of a step in the list. */
export function stepTitle(step: DraftStep | DraftStepView, names: Names): string {
  switch (step.kind) {
    case 'rest': return `Rest until ${clock(step.until)}`;
    case 'drive': return `Empty to ${names.place(step.to)?.name ?? names.city(step.to)}`;
    case 'load': {
      if (!step.load) return 'A load';
      const { from, to } = endsBetween(names, step.load);
      return `${from.name} to ${to.name}`;
    }
  }
}

/** What a trip leaves after its costs. The same load has the pay of the customer in the list of loads. */
export const leftText = (kind: 'load' | 'drive', profit: number): string =>
  (kind === 'drive' ? `Costs ${money(-profit)}` : profit < 0 ? `Loses ${money(-profit)}` : `${money(profit)} left`);

/** A rest at the very end changes nothing for the player, only for a dispatcher. The server does no more with it. */
export const lastRestText = ({ name, own }: Pick<Truck, 'name' | 'own'>, hasTrip = true): string =>
  (own?.isPlanned && hasTrip ? `At the end of the plan, it only tells your dispatcher to leave ${name} alone until then.` : 'At the end of the plan, it does not count. It needs another step after it.');

/** Which steps stop the whole draft. */
export const stuckText = (steps: readonly number[]): string => `${steps.length === 1 ? 'Step' : 'Steps'} ${listText(steps.map(String))} cannot be booked now.`;

/** Only the first two next loads show the market where they end. */
const openLoads = 2;

/** Why the player sees no loads where the plan ends, and when that changes. `drafted` are the steps that are not booked yet. */
export function unseenText(truck: Truck, drafted: readonly DraftStep[], end: string, names: Names): string {
  const see = `You see the loads of ${names.city(end)}`;
  const trips = [...stepsOf(truck).map((s) => ({ kind: s.kind, isBooked: true })), ...drafted.filter((s) => s.kind !== 'rest').map((s) => ({ kind: s.kind, isBooked: false }))];
  const last = trips.at(-1);
  if (!last) return truck.trip?.marketAt ? `${see} from ${clock(truck.trip.marketAt)}.` : `${see} when ${truck.name} is there.`;
  if (last.kind === 'drive') return `${see} when ${truck.name} is on its way there.`;
  if (trips.filter((t) => t.kind === 'load').length > openLoads) return `${see} when a load before this one has started.`;
  return last.isBooked ? `${see} in a moment.` : `${see} as soon as this is booked.`;
}
