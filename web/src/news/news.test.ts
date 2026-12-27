import { describe, expect, it } from 'vitest';
import type { News } from '../api';
import { addRead, parseRead, splitNews } from './news';

const message = (id: number, startsAt: number, personal = false): News => ({ id, startsAt, personal, text: `Message ${id}`, endsAt: null });
const ids = (list: News[]) => list.map((n) => n.id);

describe('the news', () => {
  const news = [message(4, 400), message(3, 300, true), message(2, 200), message(1, 100, true)];

  it('shows own messages first and the newest before older ones', () => {
    expect(ids(splitNews(news, []).unread)).toEqual([3, 1, 4, 2]);
  });

  it('keeps what was read apart', () => {
    const { unread, earlier } = splitNews(news, [3, 2]);
    expect(ids(unread)).toEqual([1, 4]);
    expect(ids(earlier)).toEqual([3, 2]);
  });

  it('remembers only messages that the server still shows', () => {
    expect(addRead([99, 2], 3, news)).toEqual([3, 2]);
    expect(addRead([3], 3, news)).toEqual([3]);
  });

  it('reads what the browser has stored, whatever it is', () => {
    expect(parseRead(null)).toEqual([]);
    expect(parseRead([3, 2].join())).toEqual([3, 2]);
    expect(parseRead('{"a":1},7,-2,x')).toEqual([7]);
  });
});
