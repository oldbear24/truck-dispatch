import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress } from '../address';
import type { Line, LineOrder, Lines } from './api';
import { LineFreight, tabsOf, toOrders } from './LineFreight';
import { fitting, roomAt } from './TakeOrders';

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
  it('fill what stands there, with the best ones first and never with too much', () => {
    const with3 = line({ carriers: [train], hiresAtStart: false, models: [{ id: 'm', maxLoads: 20, maxTonnes: 1000, emptyTonnes: 0 }] as unknown as Line['models'] });
    const first = order(1, 'open', { loads: 5 });
    const others = [order(2, 'open', { loads: 10, pay: 100_000 }), order(3, 'open', { loads: 9, pay: 900_000 }), order(4, 'open', { loads: 6, pay: 300_000 }), order(5, 'open', { loads: 1, pay: 1000 })];
    const room = roomAt(with3, 'a')!;
    expect(room).toMatchObject({ places: 20, loads: 20, tonnes: 1000 });
    expect(fitting(first, others, room)).toEqual([3, 4]);
    // A light boat in shallow water, or heavy loads
    expect(fitting(first, others, { ...room, tonnes: 5 * 16 + 9 * 16 })).toEqual([3]);
    expect(page({ ...with3, offers: [first, ...others] }, 1)).toContain('Fill Train 1 with the best orders');
    expect(page({ ...with3, offers: [order(1, 'open', { loads: 24 })] }, 1)).toMatch(/Train 1 has 20 places\..*20 of 24 loads fit now\. The other 4 need a second trip, and that is mostly too late\./);
  });
  const roomOf = (loads: number, tonnes: number) => ({ carrier: train, places: loads, loads, tonnes, most: tonnes });
  const hired = (first: number, last: number) => ({ first: { price: first, meters: 0, lasts: 0 }, last: { price: last, meters: 0, lasts: 0 } });
  it('bring the most together, by places or by weight, and without the cost of the trucks', () => {
    const first = order(1, 'open', { loads: 1, tonnes: 0.5, hire: hired(0, 0) });
    // A plane with 3 t left: the heavy one pays more for each load, and the light ones bring more together.
    const heavy = order(2, 'open', { loads: 3, tonnes: 1, pay: 300_000, hire: hired(0, 0) });
    const light = [order(3, 'open', { loads: 3, tonnes: 0.5, pay: 200_000, hire: hired(0, 0) }), order(4, 'open', { loads: 3, tonnes: 0.5, pay: 190_000, hire: hired(0, 0) })];
    expect(fitting(first, [heavy, ...light], roomOf(12, 3.5))).toEqual([3, 4]);
    // With few places, it is the other way round, and nothing comes that does not fit.
    expect(fitting(first, [heavy, ...light], roomOf(4, 50))).toEqual([2]);
    expect(fitting(first, [heavy, ...light], roomOf(12, 1))).toEqual([]);
    // Far trucks can eat up a good pay.
    const far = { ...heavy, hire: hired(30_000, 40_000) };
    expect(fitting(first, [far, light[0]!], roomOf(4, 50))).toEqual([3]);
  });
  it('are never worse than the simple way, in many random lists', () => {
    let seed = 7;
    const random = (from: number, to: number) => { seed = (seed * 16807) % 2147483647; return from + (seed % 10_000) / 10_000 * (to - from); };
    const simple = (first: LineOrder, others: LineOrder[], loads: number, tonnes: number) => {
      let [l, t, n] = [loads - first.loads, tonnes - first.loads * first.tonnes, 1];
      return [...others].sort((a, b) => b.pay / b.loads - a.pay / a.loads).filter((o) => { if (o.loads > l || o.loads * o.tonnes > t || n >= 20) return false; [l, t, n] = [l - o.loads, t - o.loads * o.tonnes, n + 1]; return true; });
    };
    const brings = (list: LineOrder[]) => list.reduce((sum, o) => sum + o.pay - o.loads * (o.hire.first.price + o.hire.last.price), 0);
    let better = 0;
    for (let round = 0; round < 2000; round++) {
      const isPlane = round % 2 === 0;
      const any = (id: number) => order(id, 'open', { loads: Math.round(random(1, isPlane ? 6 : 24)), tonnes: Math.round(random(1, isPlane ? 12 : 250)) / 10, pay: Math.round(random(20_000, 900_000)), hire: hired(Math.round(random(3000, 20_000)), Math.round(random(3000, 20_000))) });
      const [first, ...others] = Array.from({ length: Math.round(random(1, 30)) }, (_, i) => any(i + 1)) as [LineOrder, ...LineOrder[]];
      const [loads, tonnes] = [Math.round(random(0, isPlane ? 14 : 60)), random(-20, isPlane ? 6 : 760)];
      const ids = fitting(first, others, roomOf(loads, tonnes));
      const chosen = ids.map((id) => others.find((o) => o.id === id)!);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).not.toContain(first.id);
      if (ids.length) {
        const all = [first, ...chosen];
        expect(all.reduce((sum, o) => sum + o.loads, 0)).toBeLessThanOrEqual(loads);
        expect(all.reduce((sum, o) => sum + o.loads * o.tonnes, 0)).toBeLessThanOrEqual(tonnes + 1e-6);
        expect(all.length).toBeLessThanOrEqual(20);
      }
      const old = brings(simple(first, others, loads, tonnes));
      expect(brings(chosen)).toBeGreaterThanOrEqual(old);
      if (brings(chosen) > old) better++;
    }
    // Only that the lists have such cases at all
    expect(better).toBeGreaterThan(100);
  });
  it('count what waits there already', () => {
    const l = line({ carriers: [train], orders: [order(2, 'taken')], models: [{ id: 'm', maxLoads: 20, maxTonnes: 1000, emptyTonnes: 0 }] as unknown as Line['models'] });
    expect(roomAt(l, 'a')).toMatchObject({ places: 20, loads: 19, tonnes: 984 });
    expect(roomAt(l, 'b')).toBe(null);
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
