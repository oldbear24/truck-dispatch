import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Carrier, Line } from './api';
import { CarrierDeal } from './CarrierDeal';
import { CarrierOwnership } from './CarrierOwnership';
import { doingOf } from './doing';
import type { OfferedCarrier } from './dealerApi';
import { adviceText, dueFor, halfText, newCarrierText } from './dealerWords';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const half = { now: 6_000_000, payment: 198_750, everyDays: 7, payments: 32, fee: 360_000 };
const model = { id: 'rail_1', type: 'train', line: 'rail', name: 'Rail 1', price: 12_000_000, valueAfterYear: 9_000_000, isUsed: false, upkeepPerKm: 30, lease: { deposit: 2_750_000, payment: 150_000, everyDays: 7 }, energyPer100Km: { amount: 1400, unit: 'kWh' }, maxLoads: 20, maxTonnes: 720, slowKmh: 60, fastKmh: 90, tank: null, leastCm: null, stops: ['a'], usual: { main: '#5fa23f', second: '#f3e6c3', scheme: 'band', extras: [] }, half } as OfferedCarrier;
const line = { id: 'rail', kind: 'train', stops: [{ id: 'a', name: 'East terminal', city: 'prague' }, { id: 'b', name: 'West terminal', city: 'hamburg' }], carriers: [], orders: [], models: [] } as unknown as Line;
const deal = (more: Partial<OfferedCarrier>, balance: number) => renderToStaticMarkup(<CarrierDeal models={[{ ...model, ...more }]} all={[model]} lines={{ lines: [line] }} taken={[]} balance={balance} speed={4} onNew={() => {}} />);

describe('the third way to pay', () => {
  it('says what it costs now, each payment with its rhythm, and how much more it is in all', () => {
    expect(deal({}, 20_000_000)).toMatch(/Buy it for €120,000.*Lease it for.*Pay half now, €60,000.*32 payments of €1,987\.50, one every 7 game days.*In all, it costs €3,600 more\./s);
    expect(halfText(half, 4)).toContain('That is every 42 h of real time.');
    expect([dueFor(model, 'buy'), dueFor(model, 'half'), dueFor(model, 'lease')]).toEqual([12_000_000, 6_000_000, 2_900_000]);
    expect(newCarrierText(line, 3, 'Klara', 'a', model, 'half')).toMatchObject({ title: 'Klara is yours', detail: 'The train stands at East terminal. The other half is paid bit by bit, by itself. Now it needs an order.' });
  });

  it('is proposed when there is not enough to buy and nothing to lease, and is missing with an older server', () => {
    const small = deal({ lease: null }, 7_000_000);
    expect(small).toMatch(/Half of the price.*€60,000/s);
    expect(small).toMatch(/you can pay the rest sooner.*Nobody takes the train away\./);
    const { half: _, ...old } = model;
    expect(renderToStaticMarkup(<CarrierDeal models={[old]} all={[model]} lines={{ lines: [line] }} taken={[]} balance={20_000_000} speed={4} onNew={() => {}} />)).not.toMatch(/[Pp]ay(ing)? half/);
  });

  it('comes with a friendly word only for somebody who wants to buy, and only from the server', () => {
    const advice = { trucks: 4, weeks: null, better: 'lease', betterWeeks: 7 } as const;
    expect(deal({ advice }, 20_000_000)).toContain('With 4 vehicles, leasing it is the better way. Then you are usually ahead after 7 weeks.');
    expect(deal({ advice }, 7_000_000)).not.toContain('A word from the dealer');
    expect(deal({ advice: null }, 20_000_000)).not.toContain('A word from the dealer');
    expect(adviceText({ trucks: 8, weeks: 14, better: 'half', betterWeeks: 6 }, 'plane')).toBe('With 8 vehicles, paying half now is the better way. Then you are usually ahead after 6 weeks, and not after 14.');
    expect(adviceText({ trucks: 1, weeks: null, better: 'trucks', betterWeeks: 10 }, 'train')).toBe('You have 1 vehicle. A few more trucks first, and then this train, is usually the better way. Then you are usually ahead after 10 weeks.');
  });

  it('shows on the page what is still to pay, and what is left when one sells it', () => {
    const debt = { payment: 198_750, everyDays: 7, nextAt: new Date(2027, 0, 1, 12).getTime(), left: 20, sum: 3_750_000, back: 5_250_000, missed: 0, open: 0, short: 0, waits: false };
    const page = (more: Partial<Carrier>) => renderToStaticMarkup(<CarrierOwnership line={line} carrier={{ id: 1, number: 1, stop: 'a', trip: null, value: 9_000_000, lease: null, ...more } as Carrier} balance={1_000_000} onSay={() => {}} />);
    expect(page({ debt })).toMatch(/Yours.*Still to pay.*€37,500, in 20 payments.*Next payment.*€1,987\.50, 12:00.*Selling pays now.*€52,500.*after what is still to pay.*Pay the rest now.*Sell it/s);
    expect(page({ debt })).not.toContain('late');
    // One late payment is only a note, and two let it wait.
    expect(page({ debt: { ...debt, missed: 1, open: 198_750 } })).toMatch(/class="hint".*One payment of €1,987\.50 is late.*no fee.*Pay what is late, €1,987\.50/s);
    const two = { ...debt, missed: 2, open: 397_500, waits: true };
    expect(page({ debt: two })).toMatch(/class="notice".*2 payments are late.*Nobody takes it away/s);
    expect(doingOf(line, { id: 1, number: 1, stop: 'a', trip: null, debt: two } as Carrier, 0)).toMatchObject({ when: 'Needs you', isBad: true, cargo: '2 payments are late', next: { text: 'Pay what is late' }, rank: 0 });
    const poor = page({ debt: { ...debt, back: 0, short: 40_000 } });
    expect(poor).toContain('The dealer would pay €400 less for it than what is still to pay');
    expect(poor).not.toContain('Sell it');
    expect(page({ debt: null })).not.toMatch(/Still to pay|Pay the rest/);
  });
});
