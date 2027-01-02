import { type Ferry, knowFerries } from '../ferry/ferries';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Address } from '../address';
import type { City, Dispatcher, Freight, Leg, NextLoad, Segment, Trip, Truck } from '../api';
import { Cities, Places } from '../cities';
import { offersByCity, usableOffers, visibleCities } from '../fleet';
import type { Market } from '../hooks/useMarket';
import type { Office } from '../hooks/useDispatcher';
import { Board } from './Board';
import { DispatcherPart } from './DispatcherPart';
import { Timeline } from './Timeline';

const hour = 3_600_000;
const now = new Date().setHours(12, 10, 0, 0);
const cities = ['prague', 'kiel', 'brno'].map((id) => ({ id, name: id[0]!.toUpperCase() + id.slice(1), places: [{ id: `${id}-1`, name: `${id} port`, kind: 'port' }] }) as City);
const legs = (from: string, to: string): Leg[] => [{ fromPlace: `${from}-1`, toPlace: `${to}-1`, routeId: 'r', meters: 300_000, loaded: true }];
const stage = (kind: Segment['kind'], startsAt: number, endsAt: number): Segment => ({ kind, leg: 0, startsAt, endsAt, driveFrom: 0, driveTo: 0 });

const own = { isInherited: false, value: null, lease: null, isPlanned: false, planPausedUntil: null, planNote: null };
const base = { look: { parts: {}, paint: {}, sign: '' }, companyId: 7, companyName: 'Test', trip: null, next: null, afterNext: null, driver: { id: 1, name: 'You', readyAt: 0 }, own };
const truck = { ...base, id: 1, number: 1, type: 'truck', name: 'Božena', cityId: 'prague', placeId: 'prague-1' } as unknown as Truck;
const van = { ...truck, id: 2, number: 2, type: 'van', name: 'Flea', driver: { id: 2, name: 'Franta', readyAt: 0 } } as Truck;
const trip = { id: 9, from: 'prague', to: 'kiel', legs: legs('prague', 'kiel'), segments: [stage('drive', now - hour, now + 2 * hour)], departedAt: now - hour, arrivesAt: now + 2 * hour, dueAt: now + 3 * hour, cargo: 'steel', tonnes: 24, reward: 90_000, income: 90_000 } as Trip;
const next = {
  freightId: 31, from: 'kiel', to: 'brno', legs: legs('kiel', 'brno'), segments: [stage('drive', now + 2 * hour, now + 5 * hour)], departsAt: now + 2 * hour, arrivesAt: now + 5 * hour, dueAt: now + 4 * hour,
  cargo: 'bread', tonnes: 9, reward: 80_000, income: 70_000, profit: 20_000, costs: { fuel: 1, tolls: 1, wages: 1, upkeep: 1, dispatcher: 5_000 }, byDispatcher: true, cancelFee: 5_000,
} as NextLoad;
const busy = { ...truck, cityId: null, placeId: null, trip, next } as Truck;
const load = { id: 50, vehicle: 'truck', from: 'prague', to: 'kiel', fromPlace: 'prague-1', toPlace: 'kiel-1', cargo: 'paper', tonnes: 20, reward: 60_000, meters: 300_000, routeId: null, expiresAt: now + hour, dueAt: now + 9 * hour } as Freight;

const nothing = () => {};
const page = (content: React.ReactNode) => renderToStaticMarkup(
  <Cities value={new Map(cities.map((c) => [c.id, c]))}><Places value={new Map(cities.flatMap((c) => c.places.map((p) => [p.id, p])))}>{content}</Places></Cities>,
);
const textOf = (html: string) => html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function marketOf(fleet: Truck[], offers: Freight[]): Market {
  const visible = visibleCities(fleet);
  const byCity = offersByCity(offers, visible, now);
  return { visible, byCity, usable: usableOffers(byCity, fleet), error: null, reload: nothing };
}
const board = (fleet: Truck[], offers: Freight[], address: Partial<Address> = {}) => page(
  <Board cities={[]} homeCity="dresden" address={{ panel: 'board', ...address }} market={marketOf(fleet, offers)} fleet={fleet} balance={100_000} isPhone={false} speed={4} now={now} onDone={nothing} onCancelled={nothing} onHired={nothing} onDismissed={nothing} />,
);

describe('the board', () => {
  it('works for a new player with one truck and one van', () => {
    const text = textOf(board([truck, van], [load]));
    expect(text).toMatch(/Kiel 300 km €600 Paper, 20 t €2\.00\/km Deliver by 21:10/);
    expect(text.match(/Ready in Prague/g)).toHaveLength(2);
    expect(text).toContain('Franta');
  });

  it('has the trips of a truck as links that say everything, also what is late', () => {
    const html = board([busy], []);
    expect(html).toContain('aria-label="Now to Kiel, Steel, 24 t, 11:10 to 14:10"');
    expect(html).toContain('aria-label="Next load to Brno, Bread, 9 t, 14:10 to 17:10, 1 h late, booked by the dispatcher"');
    expect(html).toContain('href="/board?truck=1&amp;block=31"');
    expect(textOf(html)).toContain('Waits in Brno from 17:10');
  });

  it('says so when there is nothing to do', () => {
    expect(textOf(board([truck], []))).toContain('No truck loads in your cities at the moment.');
    expect(textOf(board([], []))).toContain('Calling your vehicles…');
    expect(textOf(board([truck], [], { offer: 99 }))).toContain('The load that you chose is gone.');
  });

  it('works with a server that knows only one next load without stages', () => {
    const { segments, byDispatcher, cancelFee, ...plain } = next;
    const { afterNext, ...old } = busy;
    expect(board([{ ...old, next: plain, own: { isInherited: true, value: null, lease: null } } as Truck], [])).toContain('Next load to Brno');
  });
});

describe('a chosen load', () => {
  const html = board([truck, busy, van].map((t, i) => ({ ...t, id: i + 1 })), [load], { offer: 50 });

  it('has a button for each vehicle that can take it', () => {
    const buttons = [...html.matchAll(/aria-label="(Give the load[^"]*)"/g)].map((m) => m[1]);
    expect(buttons).toEqual(['Give the load to Božena. Ready in Prague, at the load.', 'Give the load to Božena. Arrives in Brno, 17:10, then drives empty to Prague.']);
  });

  it('says why the others cannot', () => {
    expect(textOf(html)).toContain('Van, but the load is for a truck');
  });
});

describe('the dispatcher', () => {
  const terms = { wage: 40_000, everyDays: 7, perLoad: 5_000 };
  const jana = { name: 'Jana', age: 41, face: 3, hiredAt: 0, nextPayAt: now + hour, state: 'works' } as const;
  const data: Dispatcher = { person: null, rules: { minPerKm: 110, maxEmptyKm: 100 }, limits: { minPerKm: [0, 300], maxEmptyKm: [0, 500] }, terms, canHire: true, why: null };
  const part = (more: Partial<Dispatcher>, fleet = [truck, van], balance = 100_000) => page(
    <DispatcherPart office={{ data: { ...data, ...more }, error: null, reload: nothing } as Office} fleet={fleet} balance={balance} speed={4} now={now} isPhone={false} onHired={nothing} onDismissed={nothing} />,
  );

  it('has a price before anybody is hired', () => {
    const text = textOf(part({}));
    expect(text).toContain('Wage €400 every 7 game days In real time every 42 h For each load that they book €50');
    expect(text).toMatch(/First wage €400 Left in the bank €600 Hire a dispatcher/);
    expect(textOf(part({}, [truck], 10_000))).toContain('You need €300 more.');
    expect(textOf(part({ canHire: false, why: 'you have no truck' }))).toContain('You have no truck.');
  });

  it('shows the rules of the server, and a switch for each truck but not for vans', () => {
    const html = part({ person: jana });
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(textOf(html)).toMatch(/Lowest pay €1\.10\/km .*Longest empty drive to a load 100 km/);
    expect(textOf(html)).toContain('Vans are always planned by you.');
  });

  it('asks whether he may send a truck over the sea, but only where there is a ferry', () => {
    const rules = { ...data.rules, overSea: false };
    expect(textOf(part({ person: jana, rules }))).not.toContain('over the sea');
    knowFerries([{ id: 'a-b', name: 'A – B' } as Ferry]);
    expect(textOf(part({ person: jana, rules }))).toContain('Also loads over the sea Jana never sends a vehicle on a ferry.');
    expect(part({ person: jana, rules: { ...rules, overSea: true } })).toMatch(/role="switch" aria-checked="true"[^>]*><b>Also loads over the sea/);
    expect(textOf(part({ person: jana }))).not.toContain('over the sea');
    knowFerries([]);
  });

  it('says why nothing is planned', () => {
    const planned = { ...truck, own: { ...own, isPlanned: true, planNote: 'noLoad' } } as Truck;
    expect(textOf(part({ person: { ...jana, state: 'unpaid' } }, [planned]))).toContain('There was not enough money for the wage of €400.');
    expect(textOf(part({ person: { ...jana, state: 'waits' } }, [planned]))).toContain('You were away for a week');
    expect(textOf(part({ person: jana }, [planned]))).toContain('No load in sight fits your two rules.');
    const row = page(<Timeline drafts={new Map()} fleet={[planned]} now={now} perHour={76} address={{ panel: 'board' }} person={jana} picked={null} over={null} onPick={nothing} ref={null} />);
    expect(textOf(row)).toContain('No load fits');
  });
});
