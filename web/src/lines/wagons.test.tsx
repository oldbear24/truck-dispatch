import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Trailer, TrailerKind, Truck } from '../api';
import { buildCarrier } from '../garage/carriers/build';
import { plainLook } from '../garage';
import { money } from '../format';
import { lineName } from '../panels/Bank';
import type { Carrier, Line, LineOrder, OwnWagons, WagonsOnTrip } from './api';
import { wagonFor, wagonKindsOf } from './carrier';
import { TrainPicture } from './TrainPicture';
import { WagonDeal } from './WagonDeal';
import { WagonPart } from './WagonPart';
import { lossText } from './LossNote';
import { needsText, ownOf, paysText, someWagons, tooManyText, trailerNeed, wagonsText } from './wagonWords';

const wagons = (more: Partial<OwnWagons> = {}): OwnWagons => ({ kind: 'open', price: 240_000, saves: 1200, paysAfter: 200, paysMs: 70 * 86_400_000, useful: 20, most: 100, here: { a: 3, b: 0 }, away: 2, worth: 216_000, ...more });
const line = (more: Partial<Line> = {}) => ({ id: 'rail', kind: 'train', stops: [{ id: 'a', name: 'East terminal', city: 'prague' }, { id: 'b', name: 'West terminal', city: 'hamburg' }], carriers: [{ id: 1, model: 'rail_1' }], orders: [], models: [{ id: 'rail_1', maxLoads: 20 }, { id: 'rail_2', maxLoads: 32 }], wagons: [wagons()], ...more }) as unknown as Line;

describe('the wagons of a train', () => {
  it('are the right ones for each load, and containers with an older server', () => {
    const orders = [{ cargo: 'grain', wagon: 'open', items: [{ id: 1 }, { id: 2 }] }, { cargo: 'fish', wagon: 'cooled', items: [{ id: 3 }] }, { cargo: 'paper', items: [{ id: 4 }] }] as unknown as LineOrder[];
    expect(wagonKindsOf({ trip: { loads: [3, 1, 4, 9] } } as unknown as Carrier, { orders })).toEqual(['cooled', 'open', 'container', 'container']);
    expect([wagonFor({ wagon: null }), wagonFor({})]).toEqual(['container', 'container']);
    const html = renderToStaticMarkup(<TrainPicture paint={{ main: '#111111', second: '#222222' }} wagons={5} loads={(['closed', 'open', 'container', 'cooled'] as const).map((kind) => ({ cargo: 'paper', isComing: false, kind }))} onTakeOff={() => {}} />);
    expect(html).toMatch(/Paper, closed wagon 1\. Click.*open wagon 2.*container wagon 3.*cooled wagon 4/s);
    // Each kind looks different, in the drawing and in 3D.
    const points = (['container', 'open', 'closed', 'cooled'] as const).map((kind) => buildCarrier({ ...plainLook.train, loads: ['#ffffff'], wagons: [kind] }, true).body.position.length);
    expect(new Set(points).size).toBe(4);
    expect(buildCarrier({ ...plainLook.train, wagon: { kind: 'open', load: null } }, true).body.position.length).toBeLessThan(points[1]!);
  });

  it('say in a plan which go along, and which of them are own ones', () => {
    const w = (kind: WagonsOnTrip['kind'], own: number, rented: number, saves = own * 1200): WagonsOnTrip => ({ kind, own, rented, saves });
    expect(wagonsText([w('closed', 0, 1), w('open', 0, 3)], money)).toEqual({ takes: 'It takes 1 closed wagon and 3 open wagons.', own: 'All of them are rented, and that is in the price.' });
    expect(wagonsText([w('closed', 2, 1), w('open', 1, 0)], money).own).toBe('Yours are 2 closed wagons and 1 open wagon, and the others are rented. Your own ones save €36, and that is in the price already.');
    expect(wagonsText([w('closed', 2, 0)], money).own).toBe('All of them are yours. Your own ones save €24, and that is in the price already.');
    expect([renderToStaticMarkup(<WagonPart wagons={undefined} />), renderToStaticMarkup(<WagonPart wagons={null} />), renderToStaticMarkup(<WagonPart wagons={[]} />)]).toEqual(['', '', '']);
  });
});

describe('wagons at the dealer', () => {
  it('say after how many trips and how long they have paid for themselves', () => {
    expect(paysText(wagons(), money)).toBe('It saves €12 on each trip with a load on it. After 200 trips, it has paid for itself. That is about 10 weeks, if it goes along every time.');
    expect(paysText(wagons({ paysMs: 10 * 86_400_000 }), money)).toContain('about 10 days,');
    expect(paysText(wagons({ paysMs: undefined }), money)).toMatch(/has paid for itself\.$/);
    expect([ownOf(wagons()), someWagons(1, 'cooled'), someWagons(3, 'new')]).toEqual([5, '1 cooled wagon', '3 special wagons']);
  });

  it('warn only when there are more of a kind than all trains can take along', () => {
    expect([tooManyText(20, wagons()), tooManyText(99, wagons({ useful: 0 })), tooManyText(99, wagons({ useful: undefined }))]).toEqual([undefined, undefined, undefined]);
    expect(tooManyText(21, wagons())).toMatch(/^All your trains on this line together can take 20 of this kind at once\. With 21, some mostly stand around/);
  });

  it('can be bought and sold on one page', () => {
    const page = (w: OwnWagons, balance = 1_000_000) => renderToStaticMarkup(<WagonDeal all={[{ line: line(), wagons: w }]} balance={balance} onSay={() => {}} />);
    expect(page(wagons())).toMatch(/Open wagon.*New wagon.*You have 5 open wagons: 3 at East terminal, 2 with a train\..*Where shall it stand\?.*The dealer pays now.*€2,160 for the next one.*Sell some at East terminal.*Price.*€2,400.*Buy 1 open wagon/s);
    expect(page(wagons())).not.toContain('Sell some at West terminal');
    expect(page(wagons({ here: { a: 0, b: 0 }, away: 0 }))).not.toContain('The dealer pays now');
    expect(page(wagons({ here: { a: 0, b: 0 } }))).toContain('nothing, because all are with a train');
    expect(page(wagons({ most: 0 }))).toMatch(/There is no room for more wagons.*aria-disabled="true"/s);
    expect(page(wagons(), 100_000)).toContain('You need €1,400 more.');
    // The dialog for selling is a form, and one inside of another does nothing.
    expect(page(wagons())).not.toContain('<form');
  });

  it('have names in the bank', () => {
    expect([lineName({ kind: 'wagons', amount: -1, what: '3 open wagons' }), lineName({ kind: 'sale', amount: 1, what: '3 open wagons' }), lineName({ kind: 'sale', amount: 1, what: 'Rail 1' })]).toEqual(['Wagons for your trains', 'Wagons sold', 'Vehicle sold']);
  });
});

describe('the trailer that an own truck needs for an order', () => {
  const truck = (name: string, trailer: TrailerKind, cityId = 'prague') => ({ id: name.length, name, type: 'truck', cityId, trailer, trip: null, nexts: [] }) as unknown as Truck;
  const free = (kind: TrailerKind, cityId: string | null, more: Partial<Trailer> = {}) => ({ id: 9, number: 1, kind, cityId, truckId: null, reservedBy: null, ...more }) as unknown as Trailer;
  const need = (trailer: LineOrder['trailer'], fleet: Truck[], trailers: Trailer[] | null) => trailerNeed({ trailer }, fleet, trailers, 'prague', (id) => id[0]!.toUpperCase() + id.slice(1));

  it('is said before the click, with what the company can do', () => {
    expect(need('tipper', [truck('Berta', 'tipper')], [free('tipper', null, { truckId: 5 })])).toEqual({ needs: 'tipper', can: true, text: 'An own truck needs a tipper for it, and Berta has one.' });
    expect(need('tipper', [truck('Berta', 'curtain')], [free('tipper', 'prague')])?.text).toBe('An own truck needs a tipper for it, and one stands free in Prague.');
    expect(need('reefer', [truck('Berta', 'curtain')], [free('reefer', 'berlin')])).toMatchObject({ can: true, text: 'An own truck needs a cooling trailer for it, and has to fetch it first. Yours stands in Berlin.' });
    expect(need('tipper', [truck('Berta', 'curtain')], [])).toEqual({ needs: 'tipper', can: false, text: 'An own truck needs a tipper for it, and you have none. A hired one always brings the right one.' });
    expect(need('tipper', [truck('Berta', 'curtain')], [free('tipper', null, { truckId: 77 })])).toMatchObject({ can: false, text: expect.stringContaining('and yours is busy.') });
  });

  it('only names the trailer when no own truck is near', () => {
    const far = (trailer: TrailerKind) => trailerNeed({ trailer }, [truck('Berta', 'tipper')], [free('tipper', null, { truckId: 5 })], null, (id) => id);
    expect([far('tipper'), far('curtain')]).toEqual([{ needs: 'tipper', can: false, text: 'An own truck needs a tipper for it.' }, null]);
  });

  it('is nothing to think about with normal trailers, for vans, and with an older server', () => {
    const trucks = [truck('Berta', 'curtain')];
    expect([need('curtain', trucks, [free('curtain', null, { truckId: 5 })]), need(null, trucks, []), need(undefined, trucks, []), need('tipper', trucks, null)]).toEqual([null, null, null, null]);
    // But a truck that pulls something else cannot take normal goods.
    expect(need('curtain', [truck('Berta', 'tipper')], [free('tipper', null, { truckId: 5 })])).toMatchObject({ can: false });
    expect([needsText([{ trailer: 'curtain' }, { trailer: null }, {}]), needsText([{ trailer: 'tipper' }, { trailer: 'tipper' }, { trailer: 'reefer' }])]).toEqual([undefined, 'Own ones need a tipper and a cooling trailer for it.']);
  });
});

describe('a trip that loses money with late orders', () => {
  const result = (earns: number, lateCosts?: number, moreLoads: number | null = null) => ({ earns, wear: 0, moreLoads, ...(lateCosts !== undefined && { lateCosts, latePays: 1_168_000 }) });

  it('names the delay only if it would earn something without it', () => {
    expect(lossText(result(-120_700, 292_000), 4)).toBe('This trip loses €1,207, because 4 orders are late. They still pay €11,680 in this plan.');
    expect(lossText(result(-120_700, 120_700), 1)).toBe('This trip loses €1,207, because 1 order is late. It still pays €11,680 in this plan.');
    expect(lossText(result(-120_700, 120_600), 1)).toBe('This trip loses €1,207. There is no room for enough loads like these.');
    expect(lossText(result(-120_700, 0, 3), 0)).toBe('This trip loses €1,207. With 3 more loads, it would earn something.');
    expect(lossText(result(1, 500), 2)).toBeUndefined();
  });

  it('gives no reason if an older server does not know it', () => {
    expect(lossText(result(-120_700, undefined, 3), 4)).toBe('This trip loses €1,207.');
  });
});
