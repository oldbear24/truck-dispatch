// What can happen on the road, in words. The ids come from trouble.go in server/internal/sim.

interface Cause {
  /** As a title. */
  name: string;
  /** After "Waits" or "Waiting". */
  waits: string;
}

const troubles: Record<string, Cause> = {
  jam: { name: 'Traffic jam', waits: 'in a traffic jam' },
  burning_car: { name: 'Burning car', waits: 'behind a burning car' },
  lost_load: { name: 'Lost load', waits: 'behind a lost load' },
  fallen_tree: { name: 'Fallen tree', waits: 'at a fallen tree' },
  animals: { name: 'Animals on the road', waits: 'for animals on the road' },
  burst_pipe: { name: 'Burst water pipe', waits: 'at a burst water pipe' },
  bridge_joint: { name: 'Broken bridge joint', waits: 'at a broken bridge joint' },
  night_works: { name: 'Night roadworks', waits: 'at night roadworks' },
  demonstration: { name: 'Demonstration', waits: 'at a demonstration' },
  film_team: { name: 'Film team', waits: 'for a film team' },
  slow_transport: { name: 'Slow special transport', waits: 'behind a slow special transport' },
  weight_check: { name: 'Weight check', waits: 'at a weight check' },
  too_heavy: { name: 'Too heavy', waits: 'for a truck that takes what is too much' },
};

/** What is broken: after "Has". */
const breakdowns: Record<string, string> = {
  flat_tyre: 'a flat tyre', battery: 'an empty battery', hose: 'a broken brake hose', belt: 'a broken belt', lights: 'broken lights',
};

/** The server can know more kinds than this page. */
export const troubleName = (kind: string | null | undefined) => troubles[kind ?? '']?.name ?? 'Trouble on the road';
export const waitsText = (cause: string | null | undefined) => troubles[cause ?? '']?.waits ?? 'for trouble on the road';
export const brokenText = (cause: string | null | undefined) => breakdowns[cause ?? ''] ?? 'a breakdown';

/** "Flat tyre", "Broken lights" */
export function breakdownName(cause: string | null | undefined): string {
  const words = brokenText(cause).replace(/^an? /, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
