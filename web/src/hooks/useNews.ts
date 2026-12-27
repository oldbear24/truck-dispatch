import { useEffect, useState } from 'react';

/** Counts new things in each app until the player opens it. */
export function useNews(isOpen: (app: string) => boolean) {
  const [news, setNews] = useState<Record<string, number>>({});
  const seen = Object.keys(news).filter(isOpen).join();
  useEffect(() => {
    if (seen) setNews((old) => Object.fromEntries(Object.entries(old).filter(([app]) => !seen.split(',').includes(app))));
  }, [seen, news]);
  const add = (app: string, count: number) => setNews((old) => ({ ...old, [app]: (old[app] ?? 0) + count }));
  return { news: Object.fromEntries(Object.entries(news).filter(([app]) => !isOpen(app))), add };
}
