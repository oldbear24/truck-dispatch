import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { carrierModels } from '../garage/carriers/look';
import type { Carrier, Line, Lines } from './api';
import { CarrierDeal, CarrierModels } from './CarrierDeal';
import { CarrierOwnership } from './CarrierOwnership';
import type { OfferedCarrier } from './dealerApi';
import { aboutCarrier, besideOwn, carrierFacts, goneCarrierText, newCarrierText, numbersOf } from './dealerWords';
import { isCarrierModel, usualOf } from './words';

const usual = { main: '#4d9a3c', second: '#f3e6c3', scheme: 'band', extras: [] } as const;
const rail = (n: number, more: Partial<OfferedCarrier> = {}): OfferedCarrier => ({
  id: `rail_${n}`, type: 'train', line: 'rail', name: `Rail ${n}`, isUsed: false, price: [6_000_000, 12_000_000, 23_000_000][n]!, lease: n ? { deposit: 2_750_000, payment: 150_000, everyDays: 7 } : null, upkeepPerKm: [48, 60, 78][n]!,
  energyPer100Km: { amount: [680, 900, 990][n]!, unit: 'kWh' }, maxLoads: [10, 20, 32][n]!, maxTonnes: [340, 720, 1150][n]!, slowKmh: [45, 60, 65][n]!, fastKmh: [70, 90, 85][n]!, tank: null, leastCm: null, stops: ['a', 'b'], usual: { ...usual, extras: [] }, ...more,
});
const all = [rail(0), rail(1), rail(2)];
const line = { id: 'rail', kind: 'train', stops: [{ id: 'a', city: 'prague', name: 'Uhříněves' }, { id: 'b', city: 'hamburg', name: 'Billwerder' }], models: all, carriers: [], orders: [] } as unknown as Line;
const carrier = { id: 3, number: 1, name: 'Klara', model: 'rail_1', stop: 'a', trip: null } as unknown as Carrier;
const nobody = () => {};

describe('a model at the dealer', () => {
  it('says for whom it is good, for each that is for sale, and the great finds are not', () => {
    // Nobody sells the sea ship yet, so it has no words either.
    const sentences = Object.entries(carrierModels).flatMap(([type, ids]) => ids.filter((id) => !id.endsWith('_old') && !id.startsWith('sea_')).map((id) => aboutCarrier({ id, type: type as Line['kind'] })));
    expect([sentences.length, new Set(sentences).size, sentences.every((s) => s.startsWith('For '))]).toEqual([9, 9, true]);
  });

  it('is praised for what it is best in, and everybody hears the rest', () => {
    expect(carrierFacts(all[0]!, all)).toEqual([
      { isGood: true, text: 'No other train here costs less.' }, { isGood: true, text: 'No other train here needs less current.' }, { isGood: true, text: 'No other train here costs less upkeep.' },
      { isGood: false, text: 'Takes 22 fewer loads than the largest train.' }, { isGood: false, text: 'Is up to 20 km/h slower than the fastest train.' },
    ]);
    expect(carrierFacts(all[1]!, all).filter((f) => f.isGood).map((f) => f.text)).toEqual(['No other train here is faster.']);
    expect(carrierFacts(all[0]!, [all[0]!])).toEqual([]);
  });

  it('stands beside the own one', () => {
    expect(besideOwn(all[2]!, all[1], 'Klara')).toBe('Next to Klara: 12 more loads and up to 5 km/h slower.');
    expect([besideOwn(all[1]!, all[1], 'Klara'), besideOwn(all[1]!, undefined, 'Klara')]).toEqual([null, null]);
  });

  it('has the numbers of its kind', () => {
    expect(numbersOf(all[1]!).map((n) => `${n.name}: ${n.text}`)).toEqual(['Loads: Up to 20 wagons', 'Most weight: 720 t', 'Speed: 60 to 90 km/h', 'Current: 900 kWh for 100 km', 'Upkeep: €600.00 for 1,000 km']);
    const boat = numbersOf(rail(0, { type: 'boat', tank: 3_000, leastCm: 50, slowKmh: 9.5, fastKmh: 9.5, energyPer100Km: { amount: 400, unit: 'l' } })).map((n) => n.name);
    expect(boat).toEqual(['Loads', 'Most weight', 'Speed', 'Diesel', 'Upkeep', 'Tank', 'Water it needs']);
  });

  it('can be bought or leased, with the money that is due at once', () => {
    const html = (balance: number) => renderToStaticMarkup(<CarrierDeal models={[all[1]!]} all={all} lines={{ lines: [{ ...line, carriers: [carrier] }] } as Lines} taken={['Rosie']} balance={balance} speed={4} onNew={nobody} />);
    expect(html(20_000_000)).toMatch(/Rail 1.*New train.*For most days.*Buy it for €120,000.*Lease it for €1,500.*Where shall it stand.*Uhříněves.*Its name.*Price.*Buy Bruno/s);
    expect(html(3_000_000)).toMatch(/Deposit and first payment.*€29,000.*Lease Bruno/s);
    expect(html(100_000)).toMatch(/You need €28,000 more/);
  });

  it('is in the list with the trucks', () => {
    const html = renderToStaticMarkup(<CarrierModels models={all} chosen="rail_2" balance={5_000_000} />);
    expect(html).toMatch(/Trains.*Rail 0.*€60,000.*Only to buy.*Not enough money yet.*Rail 1.*Or lease it, with €29,000 now/s);
  });

  it('is never mistaken for a truck', () => expect(['rail_0', 'air_2', 'river_old', 'bozena', 'ox', 'railway'].map(isCarrierModel)).toEqual([true, true, true, false, false, false]));

  it('is the one in the middle, if the player has not chosen yet', () => {
    expect([usualOf(line).id, usualOf({ models: [{ id: 'x' }] as Line['models'] }).id]).toEqual(['rail_1', 'x']);
  });
});

describe('parting with a carrier', () => {
  const html = (more: Partial<Carrier>) => renderToStaticMarkup(<CarrierOwnership line={line} carrier={{ ...carrier, ...more }} balance={0} onSay={nobody} />);
  const lease = { payment: 150_000, everyDays: 7, nextAt: 0, deposit: 2_750_000, missed: 0, back: 2_600_000 };
  it('says what it is worth, or what it costs', () => {
    expect(html({ value: 8_000_000 })).toMatch(/Yours.*Selling pays now.*€80,000.*Sell it/s);
    expect(html({ value: null, lease })).toMatch(/Leased.*Next payment.*€1,500.*Your deposit.*€27,500.*Give it back/s);
    expect(html({ value: null, lease: { ...lease, missed: 1 } })).toContain('the train goes back by itself');
  });
  it('is not possible on the way, and an older server knows nothing of it', () => {
    expect(html({ value: 8_000_000, trip: {} as Carrier['trip'] })).toMatch(/You can sell it when Klara stands at a terminal without a plan\.(?!.*<button)/s);
    expect(html({})).toBe('');
  });
  it('is said in a short message', () => {
    expect(goneCarrierText(line, carrier, 'sold', 8_000_000)).toMatchObject({ title: 'Klara is sold', detail: 'Train 1 has left your company.' });
    expect(newCarrierText(line, 9, '', 'b', all[1]!, 'lease')).toMatchObject({ title: 'Your train is here', detail: 'The train stands at Billwerder. You get the deposit back when you give it back. Now it needs an order.' });
  });
});
