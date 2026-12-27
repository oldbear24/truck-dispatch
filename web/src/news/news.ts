import type { News } from '../api';

/** The ids of what the player has read, as this browser remembers them. */
export function parseRead(text: string | null): number[] {
  return (text ?? '').split(',').filter((id) => /^\d+$/.test(id)).map(Number);
}

/** Remembers one more, and forgets what the server no longer shows. */
export const addRead = (read: number[], id: number, news: News[]): number[] => news.map((n) => n.id).filter((k) => k === id || read.includes(k));

/** Own messages come first, because nobody else can tell the player about them. */
export function splitNews(news: News[], read: number[]): { unread: News[]; earlier: News[] } {
  const unread = news.filter((n) => !read.includes(n.id));
  return {
    unread: unread.toSorted((a, b) => Number(b.personal) - Number(a.personal) || b.startsAt - a.startsAt),
    earlier: news.filter((n) => read.includes(n.id)),
  };
}
