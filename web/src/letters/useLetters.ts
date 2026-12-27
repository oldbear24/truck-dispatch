import { useMemo, useState } from 'react';
import { type Letter, getLetters, readLetter } from '../api';
import { useLoaded } from '../hooks/useLoaded';

const none: Letter[] = [];

/** The letters that have arrived, the latest first. Without an answer there are just none, because nobody needs them to play. */
export function useLetters(unread: number | null) {
  const { data } = useLoaded(getLetters, unread);
  /** Opened here. The server hears of it, but the page does not wait. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const letters = useMemo(() => (data ?? none).map((l) => (opened.has(l.id) ? { ...l, read: true } : l)), [data, opened]);
  return {
    letters,
    markRead: ({ id, read }: Letter) => {
      if (read) return;
      setOpened((old) => new Set(old).add(id));
      readLetter(id).catch(() => {}); // it is new again after a reload
    },
  };
}

export type Letters = ReturnType<typeof useLetters>;
