import type { ReactNode } from 'react';
import type { News } from '../api';
import { past } from '../format';
import './news.css';
import type { ServerNews } from './useServerNews';

/** Messages from the people who run the server. What was read makes room, but can still be found. */
export function NewsCard({ news: { unread, earlier, markRead } }: { news: ServerNews }) {
  if (unread.length + earlier.length === 0) return null;
  return (
    <section className="card news">
      <h2>News</h2>
      {unread.length > 0 && (
        <ul>
          {unread.map((n) => (
            <NewsLine key={n.id} news={n}>
              <button type="button" className="quiet" onClick={(e) => {
                e.currentTarget.closest<HTMLElement>('[data-panel]')!.focus();
                markRead(n.id);
              }}>Got it</button>
            </NewsLine>
          ))}
        </ul>
      )}
      {earlier.length > 0 && (
        <details>
          <summary>Read already ({earlier.length})</summary>
          <ul>{earlier.map((n) => <NewsLine key={n.id} news={n} />)}</ul>
        </details>
      )}
    </section>
  );
}

export function NewsLine({ news: n, children }: { news: Pick<News, 'text' | 'personal' | 'startsAt'>; children?: ReactNode }) {
  return (
    <li className={n.personal ? 'news-line is-personal' : 'news-line'}>
      {n.personal && <b>Only for your company</b>}
      <p>{n.text}</p>
      <div><small>{past(n.startsAt)}</small>{children}</div>
    </li>
  );
}
