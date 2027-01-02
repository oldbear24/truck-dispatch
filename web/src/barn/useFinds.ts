import { useCallback, useMemo, useState } from 'react';
import { useLoaded } from '../hooks/useLoaded';
import type { Lines } from '../lines/api';
import { type AnyFind, type CarrierFind, type Find, getCarrierFinds, getFinds, isCarrierFind, keyOf } from './api';

export interface Finds {
  /** Null until they are loaded, and on a server that does not know them. */
  list: readonly Find[] | null;
  /** Trains, planes and boats. */
  carriers: readonly CarrierFind[];
  /** With the answer to a decision, or null to look again. */
  onChanged: (find: AnyFind | null) => void;
}

/** How often it asks again when the server has not finished a step yet, and after how many milliseconds. */
const [tries, pause] = [8, 2500];
/** Changes when something should have arrived or be finished, and a few times after that. Null while nothing is due. */
export function dueNow(list: readonly Pick<AnyFind, 'arrivesAt' | 'work'>[], now: number): string | null {
  const passed = list.flatMap((f) => [f.arrivesAt, f.work?.endsAt]).filter((at): at is number => at != null && at <= now);
  return passed.length ? `${passed.join()} ${Math.min(tries, Math.floor((now - Math.max(...passed)) / pause))}` : null;
}

/** Everything from barns and sheds. It looks again when something arrives or a step is finished. */
export function useFinds(now: number, lines: Lines | null): Finds {
  const [passed, setPassed] = useState('');
  // Somebody tells about a train only after some trips, so a trip that is over is a reason to look.
  const trips = lines?.lines.map((l) => l.carriers.map((c) => c.last?.at ?? 0).join()).join();
  const { data, reload } = useLoaded(async (): Promise<AnyFind[]> => (await Promise.all([getFinds(), lines ? getCarrierFinds() : []])).flat(), `${passed} ${trips}`);
  const [answers, setAnswers] = useState<{ since: unknown; list: AnyFind[] }>({ since: null, list: [] });
  // What the server has answered counts until the next list, which knows it, too.
  const all = useMemo(() => (data && answers.since === data ? data.map((f) => answers.list.find((a) => keyOf(a) === keyOf(f)) ?? f) : data), [data, answers]);
  const due = all ? dueNow(all, now) : null;
  if (due !== null && due !== passed) setPassed(due);
  const onChanged = useCallback((find: AnyFind | null) => {
    if (find) setAnswers((old) => ({ since: data, list: [find, ...(old.since === data ? old.list.filter((f) => keyOf(f) !== keyOf(find)) : [])] }));
    reload();
  }, [data, reload]);
  return useMemo(() => ({ list: all?.filter((f): f is Find => !isCarrierFind(f)) ?? null, carriers: all?.filter(isCarrierFind) ?? [], onChanged }), [all, onChanged]);
}

/** In the yard, those from a barn have numbers of their own, far above all vehicles. */
const first = 1e9;
export const inYard = (find: number) => first + find;
export const findOf = (id: number): number | null => (id >= first ? id - first : null);
