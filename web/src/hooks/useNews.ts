import { useCallback, useEffect, useState } from 'react';

/** Counts new things in each panel until the player opens it. */
export function useNews(open: string) {
  const [news, setNews] = useState<Record<string, number>>({});
  const isSeen = (news[open] ?? 0) > 0;
  useEffect(() => { if (isSeen) setNews((old) => ({ ...old, [open]: 0 })); }, [isSeen, open]);
  const add = useCallback((panel: string, count: number) => setNews((old) => ({ ...old, [panel]: (old[panel] ?? 0) + count })), []);
  return { news: { ...news, [open]: 0 }, add };
}
