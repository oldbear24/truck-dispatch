import type { Vehicle } from '../garage/catalogue/vehicles';
import { isSame } from './vehicle';

/** What a player has tried on a vehicle, step by step. */
export interface Draft {
  /** From the first try to the latest one. */
  steps: readonly Vehicle[];
  /** What the latest step is about. Moving a colour or typing a name is one step, and not a hundred. */
  about: string | null;
}

export const empty: Draft = { steps: [], about: null };
const mostSteps = 200;

/** How the vehicle looks with everything that was tried. */
export const shownIn = (draft: Draft, now: Vehicle): Vehicle => draft.steps.at(-1) ?? now;

/** @param about Set it for a change that comes in many small moves, such as "paint-main". */
export function change(draft: Draft, now: Vehicle, next: Vehicle, about: string | null = null): Draft {
  if (isSame(shownIn(draft, now), next) && shownIn(draft, now).name === next.name && shownIn(draft, now).sign === next.sign) return draft;
  const kept = about !== null && about === draft.about ? draft.steps.slice(0, -1) : draft.steps;
  return { steps: [...kept, next].slice(-mostSteps), about };
}

export const undo = ({ steps }: Draft): Draft => ({ steps: steps.slice(0, -1), about: null });

/** Back to how the vehicle is. This can be taken back, too. */
export const startAgain = (draft: Draft, now: Vehicle): Draft => change(draft, now, now);
