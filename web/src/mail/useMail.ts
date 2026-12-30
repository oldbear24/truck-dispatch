import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type DriverMessage, type MessageCount, type Option, type Truck, getMessages, readMessages } from '../api';
import { useLoaded } from '../hooks/useLoaded';
import { isWaiting, newQuestions } from './words';

interface Options {
  /** From the live connection. Null with a server that has no messages. */
  count: MessageCount | null;
  fleet: Truck[];
  now: number;
  /** A message has come while the page was open, and waits for an answer. */
  onNew: (m: DriverMessage) => void;
}

/** What the drivers have written. */
export function useMail({ count, fleet, now, onNew }: Options) {
  // One message can come in the moment when another one is answered. Then the numbers stay the same, but not the trips.
  const trigger = count && `${count.open} ${count.unread} ${fleet.map((t) => `${t.trip?.id}:${t.trip?.arrivesAt}`).join()}`;
  const { data, error, reload } = useLoaded(async () => (count ? await getMessages() : null), trigger);
  /** Answered on this page, before the server has sent the list again. */
  const [answers, setAnswers] = useState<ReadonlyMap<number, Option>>(new Map());
  const [readUpTo, setReadUpTo] = useState(0);
  const list = useMemo(() => data?.map((m): DriverMessage => {
    const answer = m.isOpen ? answers.get(m.id) : undefined;
    return { ...m, ...(answer && { isOpen: false, answer: answer.id }), isRead: m.isRead || m.id <= readUpTo };
  }) ?? null, [data, answers, readUpTo]);

  const latest = useRef(onNew);
  latest.current = onNew;
  /** The questions that the player knows of. Null until the first list, because what is in it is not news. */
  const known = useRef<ReadonlySet<number> | null>(null);
  useEffect(() => {
    if (!data) return;
    const before = known.current;
    known.current = new Set([...(before ?? []), ...data.filter((m) => m.isOpen).map((m) => m.id)]);
    if (before) newQuestions(data, before).forEach((m) => latest.current(m));
  }, [data]);

  const markRead = useCallback(() => {
    const newest = Math.max(0, ...(data ?? []).map((m) => m.id));
    if (!data?.some((m) => !m.isRead && m.id > readUpTo)) return;
    setReadUpTo(newest);
    readMessages(newest).catch(() => {}); // they are new again after a reload
  }, [data, readUpTo]);
  const onAnswered = useCallback((id: number, option: Option) => {
    setAnswers((old) => new Map(old).set(id, option));
    reload();
  }, [reload]);
  /** Only what happened on the trip that a vehicle is on now. A warning or a closed stop is somewhere else, although its cause can have the same name. */
  const near = useCallback((truckId: number, cause: string) => {
    const since = fleet.find((t) => t.id === truckId)?.trip?.departedAt ?? Infinity;
    return data?.find((m) => m.truckId === truckId && m.cause === cause && m.at >= since && m.kind !== 'radio' && m.kind !== 'closed' && m.kind !== 'postcard')?.near || undefined;
  }, [data, fleet]);

  return {
    list, error, reload, markRead, answers, onAnswered, near,
    open: list ? list.filter((m) => isWaiting(m, now)).length : count?.open ?? 0,
    unread: list ? list.filter((m) => !m.isRead).length : count?.unread ?? 0,
  };
}

export type Mail = ReturnType<typeof useMail>;
