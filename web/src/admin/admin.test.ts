import { describe, expect, it } from 'vitest';
import { inEuros, parseEuros } from './amount';
import type { FailedEvent, Price, ServerState } from './api';
import { cargoes, suitable } from './cargo';
import { lockedText, movedText, renamedText } from './effects';
import { failureOf } from './failure';
import { failureText, problemsOf, size } from './health';
import { changesOf, fromField, inField, inOrder, priceWith } from './prices';

describe('an amount of money', () => {
  it('is read as cents', () => {
    expect(['1250', '1250.5', ' 1250,50 ', '€ 0.05'].map(parseEuros)).toEqual([125_000, 125_050, 125_050, 5]);
    expect(parseEuros(inEuros(8_999_999))).toBe(8_999_999);
  });

  it('is refused if it could mean something else', () => {
    expect(['', '1,250', '1.250,50', '-5', '1e3', '1.505', 'ten'].map(parseEuros)).toEqual(Array(7).fill(null));
  });
});

describe('prices', () => {
  const fuel: Price = { name: 'fuelPerLitre', unit: 'cents per litre', value: 180, default: 150, min: 75, max: 400 };
  const pay: Price = { name: 'freightPay', unit: 'percent', value: 100, default: 100, min: 50, max: 200 };

  it('are written in the units that people use', () => {
    expect([priceWith(fuel.unit, 150), priceWith(pay.unit, 100)]).toEqual(['€1.50 per litre', '100 %']);
    expect([inField(fuel, 150), inField(pay, 100)]).toEqual(['1.50', '100']);
  });

  it('of fuel stand together, and new ones come last', () => {
    const names = ['fuelPerLitre', 'tollPerKm', 'freightPay', 'fuelGermany', 'parking', 'fuelPoland'];
    expect(inOrder(names.map((name) => ({ ...pay, name }))).map((p) => p.name)).toEqual(['fuelPerLitre', 'fuelGermany', 'fuelPoland', 'tollPerKm', 'freightPay', 'parking']);
  });

  it('stay within their limits', () => {
    expect(['0.75', '4', '0.74', '4.01', 'x'].map((t) => fromField(fuel, t))).toEqual([75, 400, null, null, null]);
    expect(['50', '200', '49', '99.5'].map((t) => fromField(pay, t))).toEqual([50, 200, null, null]);
  });

  it('change only where somebody wrote something new', () => {
    expect(changesOf([fuel, pay], {})).toEqual({});
    expect(changesOf([fuel, pay], { fuelPerLitre: '1.80', freightPay: '120' })).toEqual({ freightPay: 120 });
    expect(changesOf([fuel, pay], { fuelPerLitre: '1.5' })).toEqual({ fuelPerLitre: null });
  });
});

describe('the state of the server', () => {
  const well: ServerState = {
    version: '0.7.0', startedAt: 0, now: 0, players: 3, playersToday: 2, trucksOnTheRoad: 1, databaseBytes: 12_345_678,
    waitingEvents: [{ kind: 'market_tick', count: 12, overdue: 0, nextAt: 0 }], failedEvents: [],
    router: { answers: true, error: null, tookMs: 8 }, backup: { lastAt: null, note: 'Look at the log.' },
  };
  const failed: FailedEvent = { id: 1, kind: 'segment_end', about: { tripId: 45 }, runAt: 0, attempts: 3, retryAt: 0, error: 'no more diesel' };
  const late = [{ kind: 'market_tick', count: 12, overdue: 2, nextAt: 0 }];
  const titles = (s: Partial<ServerState>) => problemsOf({ ...well, ...s }).map((p) => p.title);

  it('has nothing to say if all is well', () => expect(titles({})).toEqual([]));

  it('names each problem once', () => {
    expect(titles({ router: { answers: false, error: 'status 501', tookMs: 5 } })).toEqual(['The routing engine does not answer']);
    const router = { answers: true, error: null, tookMs: 8 };
    expect(titles({ router: { ...router, hasOldMap: null, notOpen: [] } })).toEqual([]); // nobody has looked yet
    expect(titles({ router: { ...router, hasOldMap: false, notOpen: [] } })).toEqual([]);
    expect(titles({ router: { ...router, hasOldMap: true, notOpen: ['Graz', 'Innsbruck', 'Vienna'] } })).toEqual(['The old map is still running']);
    expect(titles({ waitingEvents: late })).toEqual(['2 events should have happened already']);
    expect(titles({ waitingEvents: late, failedEvents: [failed] })).toEqual(['1 event failed']);
    expect(titles({ failedEvents: Array(50).fill(failed) })).toEqual(['At least 50 events failed']);
  });

  it('says what a failure means', () => {
    const name = (id: string) => id.toUpperCase();
    expect(failureText(failed, name)).toBe('A vehicle cannot go on with trip 45');
    expect(failureText({ ...failed, kind: 'market_tick', about: { city: 'kiel' } }, name)).toBe('KIEL gets no new freight');
    expect(failureText({ ...failed, kind: 'storm', about: null }, name)).toContain('"storm"');
  });

  it('shows sizes that people can read', () => expect([size(1_234_567), size(12_345_678), size(2_500_000_000)]).toEqual(['1.2 MB', '12 MB', '2.5 GB']));
});

describe('what a player reads', () => {
  it('is the same as on the server', () => {
    expect(lockedText('Rude messages.')).toBe('This account is locked: Rude messages.');
    expect(lockedText('')).toBe('This account is locked: …');
    expect(renamedText('Anna Trans', 'Anna and Sons', '')).toBe('An admin has renamed your company from Anna Trans to Anna and Sons.');
    expect(movedText({ name: 'Flea', trip: { to: 'Kiel' }, hasNext: true }, 'Berlin', 'Westhafen river port', ' Stuck '))
      .toBe('An admin has moved Flea to Berlin, Westhafen river port. Its trip to Kiel is over. You neither get nor pay anything for it. Its next load is cancelled. Reason: Stuck');
    expect(movedText({ name: 'Božena', trip: null, hasNext: false }, 'Berlin', 'Westhafen river port', '')).toBe('An admin has moved Božena to Berlin, Westhafen river port.');
  });
});

describe('an action that did not work', () => {
  it('says whether it can have happened anyway', () => {
    expect(failureOf('The password is wrong.')).toEqual({ title: 'Not done.', text: 'The password is wrong.' });
    expect(failureOf('The server cannot be reached. Check your connection and try again.').title).toBe('No clear answer.');
    expect(failureOf('The server answered with error 502.').title).toBe('No clear answer.');
    expect(failureOf('This request key was used for something else.').title).toBe('Done already.');
  });
});

it('offers only places where the cargo fits', () => {
  const places = [{ id: 'a', name: 'A', kind: 'port' }, { id: 'b', name: 'B', kind: 'warehouse' }];
  const at = (id: string) => suitable(cargoes.find((c) => c.id === id)!, places).map((p) => p.id);
  expect([at('containers'), at('pallets'), at('paper'), at('steel')]).toEqual([['a'], ['b'], ['a', 'b'], []]);
});
