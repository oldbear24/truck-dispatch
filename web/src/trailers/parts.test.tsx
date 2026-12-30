import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CityNotes, Freight, NextLoad, OfferedTrailer, Trailer, Truck } from '../api';
import { planState } from '../board/words';
import { visibleCities, offersByCity, usableOffers } from '../fleet';
import type { Market } from '../hooks/useMarket';
import { trailerNotes } from '../notebook';
import { CityLoads } from '../panels/Freight';
import { cargoes, mostTonnes } from '../admin/cargo';
import { lineOf } from '../admin/logText';
import type { LogEntry } from '../admin/api';
import { HeavyLine, HeavyNote, NoTrailerPart, riskText, TakeAlong } from './PlanParts';
import { PullsMark } from './Tags';
import { TrailerDeal } from './TrailerDeal';
import { TrailerList } from './TrailerList';
import { Trailers } from './trailers';

const trailer = (id: number, kind: Trailer['kind'], at: string | number): Trailer =>
  ({ id, number: id, kind, cityId: typeof at === 'string' ? at : null, truckId: typeof at === 'number' ? at : null, reservedBy: null, isInherited: false, comesWith: null, value: 100, lease: null });
const truck = { id: 1, number: 1, type: 'truck', model: 'bozena', name: 'Božena', look: { parts: {}, paint: {}, sign: '' }, cityId: 'kiel', placeId: null, trip: null, next: null, trailer: 'curtain', own: {}, driver: { id: 1, name: 'You', readyAt: 0 } } as unknown as Truck;
const load = (id: number, needs: Freight['trailer'], o: Partial<Freight> = {}) => ({ id, vehicle: 'truck', from: 'kiel', to: `goal${id}`, cargo: 'coal', tonnes: 20, reward: 50_000, meters: 100_000, expiresAt: 9e15, trailer: needs, tooHeavy: 0, ...o }) as Freight;
const nothing = () => {};
const marketOf = (offers: Freight[]): Market => { const byCity = offersByCity(offers, visibleCities([truck]), 0); return { visible: visibleCities([truck]), byCity, usable: usableOffers(byCity, [truck]), error: null, reload: nothing }; };
const page = (content: ReactNode, trailers: Trailer[] | null = null) => renderToStaticMarkup(<Trailers value={trailers}>{content}</Trailers>);
const textOf = (html: string) => html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const city = (offers: Freight[], trailers: Trailer[] | null, chosen?: number) => page(<CityLoads city="kiel" vehicle="truck" market={marketOf(offers)} held={new Map()} sorting="perKm" notes={null} fleet={[truck]} chosen={chosen} />, trailers);

describe('the loads of a city', () => {
  const offers = [load(1, 'curtain'), load(2, 'tipper'), load(3, 'curtain', { tooHeavy: 3, tonnes: 28 })];
  const normal = [trailer(1, 'curtain', 1)];

  it('keeps those for unknown trailers in a corner, and never hides them without a word', () => {
    const html = city(offers, normal);
    expect(textOf(html)).toContain('1 load needs a tipper');
    expect(html).not.toContain('<details class="other-loads" open');
    expect(city(offers, normal, 2)).toContain('<details class="other-loads" open');
    expect(textOf(city([load(2, 'tipper'), load(4, 'reefer')], normal))).toMatch(/Nothing for your trailers at the moment\. +2 loads need other trailers/);
  });

  it('shows them like all others to somebody who has such a trailer, with a word', () => {
    const html = city(offers, [...normal, trailer(2, 'tipper', 'opole')]);
    expect(html).not.toContain('other-loads');
    expect(textOf(html)).toContain('Needs a Tipper');
    expect(textOf(html)).toContain('3 t too heavy');
  });

  it('looks as always with a server from before trailers', () => {
    const html = city([load(1, undefined, { tooHeavy: undefined })], null);
    expect(html).not.toMatch(/needs|other-loads/);
  });
});

describe('the plan of a trip', () => {
  it('is honest about a load that is too heavy', () => {
    const quote = { tooHeavy: 3, check: { chance: 5, fine: 24_000 } };
    expect(textOf(page(<HeavyNote quote={quote} />))).toMatch(/3 t too heavy.*5 %, about 1 of 20 such trips.*€240.*another truck also has to take the rest/);
    expect(textOf(page(<HeavyNote quote={{ ...quote, check: { ...quote.check, help: { quick: 22_000, cheap: 11_000 } } }} />))).toContain('Then another truck takes the rest, for €110 or €220');
    expect(textOf(page(<HeavyLine quote={quote} />))).toContain('5 % chance of a fine of €240');
    expect(riskText(null, quote)).toBe(', 3 t too heavy');
    const heard = { ...quote, check: { ...quote.check, heard: { near: 'Niemodlin', heardAt: Date.now() - 25 * 60_000 } } };
    expect(textOf(page(<HeavyNote quote={heard} />))).toContain('a weight check near Niemodlin on this road, heard 25 min ago. It may be gone');
    expect(textOf(page(<HeavyLine quote={heard} />))).toContain('The radio has warned of a check on this road.');
    expect(textOf(page(<HeavyNote quote={quote} />))).not.toContain('warned');
    expect(page(<><HeavyNote quote={{ tooHeavy: 0, check: null }} /><HeavyLine quote={{}} /></>)).toBe('');
    expect(riskText(load(1, 'curtain'), null)).toBe('');
  });

  it('knows a way to the trailer, or to the dealer', () => {
    const say = (city: string | null, t = truck, own: Trailer[] = []) => page(<NoTrailerPart lacks={{ kind: 'tipper', city, id: city === null ? null : 5, message: 'This load needs a tipper.' }} truck={t} onFetch={nothing} />, own);
    const free = [trailer(5, 'tipper', 'opole')];
    expect(textOf(say('opole', truck, free))).toMatch(/can fetch tipper 5 in Opole first, and then take this load\.\s+Show me that plan/);
    expect(say('opole', { ...truck, cityId: null, trip: {} } as Truck, free)).not.toContain('<button');
    expect(textOf(say(null))).toContain('Nobody needs a tipper to do well here.');
    expect(textOf(say(null, truck, [trailer(2, 'tipper', 8)]))).toContain('Your tipper has other work now.');
    expect(say(null)).toContain('href="/trucks/dealer/tipper"');
  });

  it('offers another trailer for an empty trip only where one stands', () => {
    const all = [trailer(1, 'curtain', 1), trailer(2, 'reefer', 'kiel')];
    expect(textOf(page(<TakeAlong truck={truck} chosen={null} isBusy={false} onChoose={nothing} />, all))).toBe(' Trailer Keep normal trailer 1 Take a cooling trailer along ');
    expect(page(<TakeAlong truck={truck} chosen={null} isBusy={false} onChoose={nothing} />, [all[0]!])).toBe('');
    expect(page(<TakeAlong truck={truck} chosen={null} isBusy={false} onChoose={nothing} />, null)).toBe('');
  });
});

describe('the trailers beside the vehicles', () => {
  it('are closed until there is something to see', () => {
    expect(page(<TrailerList fleet={[truck]} />, [trailer(1, 'curtain', 1)])).not.toContain(' open');
    expect(page(<TrailerList fleet={[truck]} />, [trailer(1, 'curtain', 1), trailer(2, 'reefer', 'kiel')])).toContain('<details class="trailer-list" open');
    expect(page(<TrailerList fleet={[truck]} />, null)).toBe('');
  });

  it('say what they are good for before anybody pays', () => {
    const offer: OfferedTrailer = { kind: 'tipper', price: 2_400_000, valueAfterYear: 1_980_000, lease: { deposit: 600_000, payment: 26_000, everyDays: 7 }, extraFuelPercent: 0, cargo: [{ id: 'coal', season: null, cities: ['katowice'] }, { id: 'salt', season: 'winter', cities: ['hamburg'] }] };
    const deal = (balance: number) => textOf(page(<TrailerDeal offer={offer} fleet={[truck]} market={marketOf([load(2, 'tipper')])} homeCity="kiel" balance={balance} speed={4} onNew={nothing} />, []));
    expect(deal(5_000_000)).toMatch(/Nobody needs one\. .*1 load needs a tipper.*Coal .*Salt only in winter .*Buy it for €24,000.*Lease it for €260 every 7 game days.*Buy the tipper/);
    expect(deal(700_000)).toContain('Lease the tipper');
    expect(deal(10_000)).toContain('more.');
  });
});

describe('the board and the notebook', () => {
  it('say what a truck pulls, also later', () => {
    expect(textOf(page(<PullsMark kind="tipper" then="curtain" />))).toContain('Has a tipper, and a normal trailer after its loads');
    expect(textOf(page(<PullsMark kind={null} />))).toContain('Has no trailer');
  });

  it('tell why the dispatcher finds nothing', () => {
    const person = { name: 'Jana', state: 'works' } as Parameters<typeof planState>[1];
    const state = (kind: Truck['trailer']) => planState({ ...truck, next: null as NextLoad | null, trailer: kind, own: { isPlanned: true, planNote: 'noLoad' } } as Truck, person, 0)!.text;
    expect([state(undefined), state('tipper'), state(null)]).toEqual(['No load in sight fits your two rules.', 'No load in sight fits your two rules and its trailer.', 'It has no trailer, and the dispatcher never fetches one.']);
  });

  it('count the visits with special loads', () => {
    const notes = (visits: number, seen: number) => trailerNotes({ visits, trailers: [{ kind: 'tipper', visits: seen }] } as CityNotes).map((t) => `${t.name} ${t.text}`);
    expect([notes(5, 2), notes(3, 3), notes(1, 1), notes(4, 0)]).toEqual([['Tipper on 2 of 5 visits'], ['Tipper on every visit'], ['Tipper on your visit'], []]);
    expect(trailerNotes({ visits: 3 } as CityNotes)).toEqual([]);
  });
});

describe('the admin', () => {
  it('reads where the police stands only after a click', () => {
    const line = lineOf({ admin: 'boss', action: 'start_trouble', subject: 'weight_check', before: null, after: { near: 'Niemodlin', hours: 3 }, at: 0 } as unknown as LogEntry, { city: (c) => c, place: (p) => p, units: {} });
    expect(line.what + line.more.join()).not.toContain('Niemodlin');
    expect(line.spoilers).toEqual(['Near Niemodlin']);
  });

  it('can make only heavy cargo too heavy', () => {
    const most = (id: string) => mostTonnes(cargoes.find((c) => c.id === id)!);
    expect([most('coal'), most('steel'), most('furniture'), most('fish')]).toEqual([30, 30, 12, 18]);
  });
});
