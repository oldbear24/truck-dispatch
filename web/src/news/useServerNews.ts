import { useMemo, useRef, useState } from 'react';
import { type News, type Truck, getNews } from '../api';
import { useLoaded } from '../hooks/useLoaded';
import { read, write } from '../storage';
import { addRead, parseRead, splitNews } from './news';

const none: News[] = [];

/** Counts up whenever the server has sent one of the trucks again. An admin may have changed something then. */
function useChanges(fleet: Truck[]): number {
  const last = useRef({ fleet, count: 0 });
  const before = last.current.fleet;
  if (fleet.length !== before.length || fleet.some((t, i) => t !== before[i])) last.current = { fleet, count: last.current.count + 1 };
  return last.current.count;
}

/** The messages of the people who run the server. Without an answer there are just none, because nothing depends on them. */
export function useServerNews(companyId: number, fleet: Truck[]) {
  const { data } = useLoaded(getNews, useChanges(fleet));
  const key = `truck-dispatch-news-${companyId}`;
  const [seen, setSeen] = useState(() => parseRead(read(key)));
  const news = data ?? none;
  return {
    ...useMemo(() => splitNews(news, seen), [news, seen]),
    markRead: (id: number) => {
      const next = addRead(seen, id, news);
      setSeen(next);
      write(key, next.join());
    },
  };
}

export type ServerNews = ReturnType<typeof useServerNews>;
