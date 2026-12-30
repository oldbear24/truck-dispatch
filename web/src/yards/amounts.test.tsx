import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { type Back, build, buyYard, growYard, moveYard, Outdated, Refused, type YardFuel, type Yard } from '../api';
import { litres } from '../fuel/words';
import { backNow, oldAmount, orReload, stopText } from './amounts';
import { Changed } from './Ask';
import { Station, wishOf } from './Station';

const back: Back = [{ amount: 750_000, until: 1000 }, { amount: 375_000, until: null }];
const text = (now: number, list = back) => stopText(list, now, (c) => `€${c / 100}`, (at) => `at ${at}`);

describe('what comes back', () => {
  it('is the first amount that is not over yet', () => {
    expect([0, 1000, 1001, 9e12].map((now) => backNow(back, now))).toEqual([750_000, 750_000, 375_000, 375_000]);
    expect([backNow(null, 0), backNow(undefined, 0)]).toEqual([0, 0]);
  });

  it('is said with its end, and with what it is after that', () => {
    expect(text(1000)).toBe('If you stop until at 1000, you get €7500 back. After that, it is €3750.');
    expect(text(1001)).toBe('If you stop now, you get €3750 back.');
  });
});

describe('an amount that has changed', () => {
  it('is only a surprise for the same question', () => {
    expect(oldAmount({ about: 'workshop 1', amount: 750_000 }, 'workshop 1', 750_000)).toBeNull();
    expect(oldAmount({ about: 'workshop 1', amount: 750_000 }, 'workshop 1', 900_000)).toBe(750_000);
    expect(oldAmount({ about: 'workshop 1', amount: 750_000 }, 'office 1', 250_000)).toBeNull();
  });

  it('is shown beside the old one', () => {
    expect(renderToStaticMarkup(<Changed old={750_000} now={900_000} />)).toContain('This has another price now.</b> It is €9,000, and it was €7,500.');
    expect(renderToStaticMarkup(<Changed old={750_000} now={375_000} isBack />)).toContain('You get another amount now.');
  });

  it('is loaded again only when the server says so', async () => {
    const reload = vi.fn();
    await expect(orReload(Promise.reject(new Refused('no money')), reload)).rejects.toThrow('no money');
    expect(reload).not.toHaveBeenCalled();
    await expect(orReload(Promise.reject(new Outdated('another price')), reload)).rejects.toThrow('another price');
    expect(reload).toHaveBeenCalledOnce();
    expect(await orReload(Promise.resolve(5), reload)).toBe(5);
  });
});

it('sends the price that the player has seen with everything that costs money', async () => {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (path: string, { body }: { body: string }) => {
    sent.push([path, JSON.parse(body)]);
    return new Response('{"error":"this has another price now, look at it again"}', { status: 409 });
  });
  const answers = await Promise.allSettled([build(1, 2, 'office', 250, 'k'), buyYard('kiel', 's', 1200, 'k'), growYard(1, 2500, 'k'), moveYard(1, 's', 0, 'k')]);
  vi.unstubAllGlobals();
  expect(sent).toEqual([
    ['/api/yards/1/build', { plot: 2, kind: 'office', price: 250, key: 'k' }], ['/api/yards', { city: 'kiel', siteId: 's', price: 1200, key: 'k' }],
    ['/api/yards/1/grow', { price: 2500, key: 'k' }], ['/api/yards/1/move', { siteId: 's', price: 0, key: 'k' }],
  ]);
  for (const a of answers) expect(a.status === 'rejected' && a.reason).toBeInstanceOf(Outdated);
});

it('orders as much fuel as the server has room for', () => {
  const fuel: YardFuel = { litres: 1001, tank: 5000, room: 3998, price: 140, ordered: null, offer: { price: 141, until: 0 } };
  expect(renderToStaticMarkup(<Station yard={{ id: 1 } as Yard} fuel={fuel} now={0} />)).toContain(`Order ${litres(3998)}`);
  // The last step of the slider is below that.
  expect([3900, 3899, 100].map((v) => wishOf(v, 3998, 100))).toEqual([3998, 3998, 100]);
  expect(wishOf(3800, 3998, 100)).toBe(3800);
});
