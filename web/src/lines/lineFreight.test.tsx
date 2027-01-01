import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress } from '../address';
import type { Line, LineOrder, Lines } from './api';
import { LineFreight, tabsOf, toOrders } from './LineFreight';

const now = new Date('2027-01-01T12:00:00').getTime();
const min = 60_000;
const order = (id: number, state: LineOrder['state'], more: Partial<LineOrder> = {}): LineOrder => ({
  id, from: 'a', to: 'b', fromPlace: 'x', toPlace: 'y', cargo: 'paper', loads: 24, tonnes: 16, pay: 2_400_000, expiresAt: now + 50 * min, dueMs: 120 * min, dueAt: state === 'taken' ? now - 5 * min : null, state, giveBackFee: 1, paid: null, penalty: null,
  hire: { first: { price: 1, meters: 1, lasts: 1 }, last: { price: 1, meters: 1, lasts: 1 } }, items: state === 'taken' ? [{ id: 1, state: 'inStore', by: null, freightId: null, carrier: null, arrivesAt: null }] : [], ...more,
}) as unknown as LineOrder;
const line = (more: Partial<Line> = {}): Line => ({ id: 'rail', kind: 'train', meters: 695_000, points: [], closesMs: 0, departures: [], models: [{ id: 'm', maxLoads: 20 }], carriers: [], offers: [], orders: [], stops: [{ id: 'a', place: 'a', city: 'prague', name: 'East terminal', at: [0, 0] }, { id: 'b', place: 'b', city: 'hamburg', name: 'West terminal', at: [1, 1] }], ...more }) as unknown as Line;
const train = { id: 7, number: 1, model: 'm', name: null, stop: 'a', busyUntil: null, trip: null } as unknown as Line['carriers'][number];
const page = (l: Line, chosen?: number) => renderToStaticMarkup(<LineFreight lines={{ lines: [l] } as unknown as Lines} line={l} chosen={chosen} fleet={[]} now={now} tabs={<p>tabs</p>} />);

describe('the orders for trains, planes and boats on the freight page', () => {
  it('have addresses like the loads for trucks', () => expect([formatAddress(toOrders('rail')), formatAddress(toOrders('air', 41))]).toEqual(['/freight/train', '/freight/plane/41']));
  it('stand in a list with the own ones first, and a late one says so', () => {
    const html = page(line({ carriers: [train], offers: [order(1, 'open')], orders: [order(2, 'taken')] }));
    expect(html.indexOf('/freight/train/2')).toBeLessThan(html.indexOf('/freight/train/1'));
    expect(html).toContain('late since');
    expect(html).toContain('€1,000 each');
    expect(html).toContain('Train 1 is here');
  });
  it('show the whole way of a chosen one, and can be taken', () => {
    const html = page(line({ carriers: [train], offers: [order(1, 'open')] }), 1);
    expect(html).toContain('Take this order');
    expect(html).toContain('It has 20 places, so this order needs more than one trip.');
    expect(html.indexOf('East terminal')).toBeLessThan(html.indexOf('West terminal'));
  });
  it('can be taken together with others from the same stop, and trucks can bring them at once', () => {
    const offers = [order(1, 'open'), order(3, 'open'), order(4, 'open', { from: 'b' })];
    const html = page(line({ carriers: [train], offers, hiresAtStart: false }), 1);
    expect(html).toContain('Take more with it');
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-checked="false"[^>]*>.*Hired trucks bring the loads to the/);
    // With trucks, the price has to be known before anything can be taken.
    expect(page(line({ carriers: [train], offers, hiresAtStart: true }), 1)).toMatch(/aria-disabled="true"[^>]*>Take this order/);
  });
  it('are taken one by one with an older server', () => {
    const html = page(line({ carriers: [train], offers: [order(1, 'open'), order(3, 'open')] }), 1);
    expect(html).not.toContain('Take more with it');
    expect(html).not.toContain('Hired trucks bring');
  });
  it('say when a hired truck waits for money', () => expect(page(line({ carriers: [train], orders: [order(2, 'taken', { items: [{ id: 1, state: 'inFarStore', by: null, freightId: null, carrier: null, arrivesAt: null, waitsFor: 'money' }] })] }))).toContain('1 load waits because there is not enough money. Hired trucks come by themselves as soon as there is.'));
  it('lead to the dealer while one has no train', () => expect(page(line({ offers: [order(1, 'open')] }), 1)).toContain('Get your first train'));
  it('lead to the train that can be loaded now', () => expect(page(line({ carriers: [train], orders: [order(2, 'taken')] }))).toMatch(/Train 1\.<\/span><a[^>]*href="\/trucks\/[^"]*load"/));
  it('say so when somebody else has taken it', () => expect(page(line({ carriers: [train] }), 99)).toContain('This order is gone'));
  it('have a tab only where the company has something', () => {
    expect(tabsOf(null)).toEqual([]);
    expect(tabsOf({ lines: [line(), line({ id: 'air', carriers: [train] })] } as unknown as Lines).map((l) => l.id)).toEqual(['air']);
  });
});
