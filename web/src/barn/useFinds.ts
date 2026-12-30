import { useCallback, useState } from 'react';
import { useLoaded } from '../hooks/useLoaded';
import type { Yard } from '../api';
import { type Find, getFinds } from './api';

export interface Finds {
  /** Null until they are loaded, and on a server that does not know them. */
  list: readonly Find[] | null;
  /** With the answer to a decision, or null to look again. */
  onChanged: (find: Find | null) => void;
}

/** How often it asks again when the server has not finished a step yet, and after how many milliseconds. */
const [tries, pause] = [8, 2500];
/** Changes when something should have arrived or be finished, and a few times after that. Null while nothing is due. */
export function dueNow(list: readonly Find[], now: number): string | null {
  const passed = list.flatMap((f) => [f.arrivesAt, f.work?.endsAt]).filter((at): at is number => at != null && at <= now);
  return passed.length ? `${passed.join()} ${Math.min(tries, Math.floor((now - Math.max(...passed)) / pause))}` : null;
}

/** Everything from barns. It looks again when something arrives or a step is finished. */
export function useFinds(now: number): Finds {
  const [passed, setPassed] = useState('');
  const { data, reload } = useLoaded(getFinds, passed);
  const [answers, setAnswers] = useState<{ since: unknown; list: Find[] }>({ since: null, list: [] });
  // What the server has answered counts until the next list, which knows it, too.
  const list = data && answers.since === data ? data.map((f) => answers.list.find((a) => a.id === f.id) ?? f) : data;
  const due = list ? dueNow(list, now) : null;
  if (due !== null && due !== passed) setPassed(due);
  const onChanged = useCallback((find: Find | null) => {
    if (find) setAnswers((old) => ({ since: data, list: [find, ...(old.since === data ? old.list.filter((f) => f.id !== find.id) : [])] }));
    reload();
  }, [data, reload]);
  return { list, onChanged };
}

/** In the yard, those from a barn have numbers of their own, far above all vehicles. */
const first = 1e9;
export const inYard = (find: number) => first + find;
export const findOf = (id: number): number | null => (id >= first ? id - first : null);

/** For a server that does not say where a find stands: the yard with the best workshop, or the one at home, as it chooses at the purchase. */
export function barnYard(yards: readonly Yard[]): number | undefined {
  const workshop = ({ plots }: Yard) => Math.max(0, ...plots.map((p) => (p.kind === 'workshop' ? p.level : 0)));
  return yards.toSorted((a, b) => workshop(b) - workshop(a) || Number(b.isHome) - Number(a.isHome) || a.id - b.id)[0]?.id;
}
