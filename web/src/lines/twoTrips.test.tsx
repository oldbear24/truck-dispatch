import { describe, expect, it } from 'vitest';
import { clock } from '../format';
import type { Line, LineOrder } from './api';
import { fitIn, isOfferInTime, isRestInTime, oneMore, oneMoreText, restText, splitOf, splitText } from './twoTrips';

const h = 3_600_000;
const now = new Date(2027, 0, 4, 10).getTime();
const until = clock(now + 28 * h);
const hire = { first: { price: 0, meters: 0, lasts: h }, last: { price: 0, meters: 0, lasts: h } };
const order = (id: number, loads: number, tonnes: number, more: Partial<LineOrder> = {}) => ({ id, loads, tonnes, cargo: 'gravel', pay: loads * 10_000, from: 'a', to: 'b', dueMs: 28 * h, dueAt: null, hire, ...more }) as unknown as LineOrder;
const trips: Line['trips'] = { a: { firstMs: 6 * h, againMs: 10 * h } };

describe('an order that does not fit as a whole', () => {
  it('is counted by places and by weight, whichever ends first', () => {
    expect([fitIn({ loads: 60, tonnes: 760 }, 23), fitIn({ loads: 5, tonnes: 760 }, 23), fitIn({ loads: 5, tonnes: 10 }, 23), fitIn({ loads: -2, tonnes: 100 }, 1), fitIn({ loads: 9, tonnes: 4.8 }, 0.6)]).toEqual([33, 5, 0, 0, 8]);
    // The second order gets what the first one leaves.
    const { parts, free } = splitOf([order(1, 20, 23), order(2, 20, 23)], { loads: 60, tonnes: 760 });
    expect(parts.map((p) => [p.now, p.rest])).toEqual([[20, 0], [13, 7]]);
    expect(free).toEqual({ loads: 27, tonnes: 1 });
  });

  it('can go in two trips on a boat, and the page says until when', () => {
    const [part] = splitOf([order(1, 20, 25)], { loads: 60, tonnes: 300 }).parts;
    expect(splitText('boat', part!, true, now)).toEqual({ isBad: false, text: `12 of 20 loads fit now. The other 8 can go with the next trip, in time until ${until}.` });
    expect(splitText('boat', part!, false, now)).toEqual({ isBad: true, text: '12 of 20 loads fit now. The other 8 would be too late with the next trip.' });
    expect(splitText('boat', part!, undefined, now)).toEqual({ isBad: false, text: '12 of 20 loads fit now. The other 8 can go with the next trip.' });
    expect(splitText('boat', { order: order(1, 2, 25), now: 1, rest: 1 }, undefined, now).text).toBe('1 of 2 loads fits now. The other one can go with the next trip.');
    expect(splitText('boat', { order: order(1, 20, 25), now: 0, rest: 20 }, true, now).text).toBe(`None of these 20 loads fits now. They can go with the next trip, in time until ${until}.`);
  });

  it('promises the next trip only as long as that has room, too', () => {
    const { parts } = splitOf([order(1, 36, 23), order(2, 10, 25), order(3, 19, 23)], { loads: 60, tonnes: 660 }, { loads: 60, tonnes: 660 });
    expect(parts.map((p) => [p.now, p.rest, p.isTooMuch])).toEqual([[28, 8, undefined], [0, 10, undefined], [0, 19, true]]);
    expect(splitText('boat', parts[2]!, true, now)).toEqual({ isBad: true, text: 'None of these 19 loads fits now. They need more than two trips.' });
    expect(restText('boat', 1, true, null, true).text).toBe('The other one needs more than two trips.');
  });

  it('is only a warning for a train and a plane', () => {
    for (const kind of ['train', 'plane'] as const) {
      expect(restText(kind, 8, undefined, null)).toEqual({ isBad: true, text: 'The other 8 need a second trip, and that is mostly too late.' });
      expect(restText(kind, 1, false, null)).toEqual({ isBad: true, text: 'The other one would be too late with the next trip.' });
      expect(restText(kind, 1, true, now)).toEqual({ isBad: false, text: 'The other one needs a second trip.' });
    }
    expect(splitText('train', { order: order(1, 20, 25), now: 0, rest: 20 }, undefined, now).text).toBe('None of these 20 loads fits now. They need a second trip, and that is mostly too late.');
  });

  it('is in time only if the server says how long both trips take', () => {
    // Trucks, the first trip, the second one, and trucks again: 1 + 6 + 10 + 1 hours
    expect([18, 17.9].map((d) => isOfferInTime(order(1, 9, 9, { dueMs: d * h }), trips, now))).toEqual([true, false]);
    expect([isOfferInTime(order(1, 9, 9), undefined, now), isOfferInTime(order(1, 9, 9, { from: 'x' }), trips, now)]).toEqual([undefined, undefined]);
    expect([isRestInTime(order(1, 9, 9), trips, now, now + 11 * h), isRestInTime(order(1, 9, 9), trips, now, now + 10 * h), isRestInTime(order(1, 9, 9), trips, undefined, now), isRestInTime(order(1, 9, 9), trips, now, null)]).toEqual([true, false, undefined, undefined]);
    const nights: Line['trips'] = { a: { firstMs: 6 * h, againMs: 10 * h, againAtAnchorMs: 20 * h } };
    expect([isRestInTime(order(1, 9, 9), nights, now, now + 15 * h), isRestInTime(order(1, 9, 9), nights, now, now + 15 * h, true), isRestInTime(order(1, 9, 9), trips, now, now + 15 * h, true)]).toEqual([true, false, true]);
  });

  it('is named for a boat that is not full, but only if its rest is surely in time', () => {
    const free = { loads: 27, tonnes: 76.4 };
    const others = [order(1, 2, 23), order(2, 12, 23, { pay: 320_000 }), order(3, 12, 23, { pay: 900_000, dueMs: 5 * h }), order(4, 12, 90)];
    expect(oneMore(others, free, trips, now)?.id).toBe(2);
    expect([oneMore(others, free, undefined, now), oneMore(others, { loads: 0, tonnes: 76 }, trips, now), oneMore([others[0]!], free, trips, now)]).toEqual([undefined, undefined, undefined]);
    expect(oneMoreText(others[1]!, free)).toBe('There is room for 76 t more. One more order can go in two trips: Gravel, 12 loads of 23 t, for €3,200.');
  });
});
