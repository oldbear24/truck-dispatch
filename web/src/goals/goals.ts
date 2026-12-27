import type { Goal, GoalId } from '../api';
import { money } from '../format';

/** What a goal is called, and how to reach it. A server that is newer than the page may know more goals. */
const texts: Record<GoalId, { title: (g: Goal) => string; how: string }> = {
  delivery: { title: () => 'Make your first delivery', how: 'Choose a load in Freight, look at the plan and send a vehicle.' },
  other_city: { title: () => 'Deliver to another city', how: 'Look where the truck ends up. It needs a good load from there, too.' },
  next_load: { title: () => 'Let a vehicle go on by itself', how: 'While it drives, choose its next load. On arrival it starts at once, also while you sleep.' },
  cities: { title: (g) => `See ${g.of} other cities`, how: 'Every city is different. The Notebook remembers what your vehicles have found.' },
  earnings: { title: (g) => `Get ${money(g.of)} from customers`, how: 'Long trips bring more at once. Short ones with the van fill the time between.' },
  vehicle: { title: () => 'Get another vehicle', how: 'Look at the dealer under Vehicles. Leasing needs much less money at the start than buying.' },
  driver: { title: () => 'Hire a driver', how: 'Place a job advert under People, talk to three people and choose one of them.' },
};

export const isDone = (g: Goal) => g.now >= g.of;

export interface GoalLine { id: GoalId; title: string; isDone: boolean; /** Only for the first one that is open. */ how?: string; /** Such as "2 of 3", if there is something to count. */ progress?: string }

/** The goals for reading. Only the next one says how to reach it, so that nobody has to read everything at once. */
export function goalLines(goals: Goal[]): GoalLine[] {
  const known = goals.filter((g) => g.id in texts);
  const next = known.find((g) => !isDone(g));
  return known.map((g) => ({
    id: g.id, title: texts[g.id].title(g), isDone: isDone(g),
    ...(g === next && { how: texts[g.id].how }),
    ...(!isDone(g) && g.of > 1 && g.now > 0 && { progress: g.id === 'earnings' ? `${money(g.now)} so far` : `${g.now} of ${g.of}` }),
  }));
}
