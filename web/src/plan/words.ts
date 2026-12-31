import type { DraftStepView, Quote, StepTime } from '../api';
import { stepsOf } from '../fleet';
import { clock, duration } from '../format';
import type { Names } from '../names';
import { tripEnds } from '../names';

/** How sure it is that a load arrives in time. */
export const spareText = ({ spareMs }: Pick<StepTime, 'spareMs'>): string => (spareMs < 0 ? `${duration(-spareMs)} late` : `${duration(spareMs)} to spare`);

/** Why a load is late, in one sentence. Steps count from 1 on the page. */
export function reasonText({ reason }: Pick<StepTime, 'reason'>): string | null {
  if (!reason) return null;
  const [took, step] = [duration(reason.ms), `step ${(reason.step ?? 0) + 1}`];
  switch (reason.what) {
    case 'trip': return `The trip that it is on now takes too long: ${took} more.`;
    case 'before': return `The longest part before it is ${step}: ${took}.`;
    case 'pause': return `The longest part before it is the rest before ${step}: ${took}.`;
    case 'empty': return `The empty drive to the load takes ${took}.`;
    case 'rests': return `The daily rest of the driver takes ${took}.`;
    case 'breaks': return `The breaks of the driver take ${took}.`;
    case 'loading': return `Loading and unloading take ${took}.`;
    case 'workshop': return `The workshop takes ${took}.`;
    case 'other': return `Fuel, trailer and other stops take ${took}.`;
    case 'road': return `The road is too long: ${took} of driving. No vehicle can bring it in time.`;
  }
}

/** Where a planned trip goes. */
export const planGoal = (names: Names, plan: Pick<Quote, 'from' | 'to' | 'legs'>) => tripEnds(names, plan).to;

/** The names of the two ends of a step, for its title. */
export function stepTitle(step: DraftStepView | { kind: 'rest'; until: number }, names: Names): string {
  switch (step.kind) {
    case 'rest': return `Rest until ${clock(step.until)}`;
    case 'drive': return `Empty to ${names.place(step.to)?.name ?? names.city(step.to)}`;
    case 'load': return step.load ? `${names.city(step.load.from)} to ${names.city(step.load.to)}` : 'A load';
  }
}

export const isBookedLate = (s: ReturnType<typeof stepsOf>[number]) => (s.time ? s.time.spareMs < 0 : s.dueAt != null && s.arrivesAt > s.dueAt);
