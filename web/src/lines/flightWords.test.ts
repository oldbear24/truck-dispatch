import { describe, expect, it, vi } from 'vitest';
import type { ClosedRunway, FlightQuote, Risk } from './api';
import { atGoal, closedText, flyBackText, landsOf, needsToWait, riskTexts, troubleAtGoal, waitChoices } from './flightWords';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const cities = { start: 'Prague', goal: 'Vienna', other: 'Brno' };
const min = 60_000;
const risk = (kind: Risk['kind'], chance: number, lands: number | null = null, costsAtMost = 140_000, lateAtMost = 29 * min): Risk => ({ kind, chance, lands, costsAtMost, lateAtMost });
const quote = (waits: number, ...some: Risk[]): Pick<FlightQuote, 'risks' | 'fuel'> => ({ fuel: { kg: 890, leastKg: 590, mostKg: 1600, wayKg: 290, reserveKg: 300, waitsMs: waits * min, kgPerMinute: 20 }, risks: [...some, ...(['fog', 'storm', 'stormAtStart', 'engineFire'] as const).filter((k) => !some.some((r) => r.kind === k)).map((k) => risk(k, 0))] });
const texts = (...args: Parameters<typeof quote>) => riskTexts(quote(...args), cities).map((t) => t.text);

describe('what a flight plan says', () => {
  it('tells what the fuel brings in fog', () => {
    expect(texts(30, risk('fog', 100, 20))).toEqual(['With this fuel, it can wait 30 min over Vienna. In this fog, it lands there in 20 of 100 flights, otherwise in Brno, which costs up to €1,400 more.']);
    expect(texts(0, risk('fog', 100, 0))[0]).toBe('With this fuel, it cannot wait over Vienna. In this fog, it cannot land there and goes to Brno, which costs up to €1,400 more.');
    expect(texts(45, risk('storm', 100, 100))[0]).toBe('With this fuel, it can wait 45 min over Vienna. In this thunderstorm, it always lands there, up to 29 min late.');
  });

  it('tells how likely bad weather is when nobody is sure', () => {
    expect(texts(0, risk('fog', 10, 0))[0]).toBe('With this fuel, it cannot wait over Vienna. In 10 of 100 cases, there is fog. Then it cannot land there and goes to Brno, which costs up to €1,400 more.');
    expect([landsOf(risk('fog', 10, 0)), landsOf(risk('fog', 100, 20)), landsOf(risk('fog', 50, 60))]).toEqual([90, 20, 80]);
    expect(troubleAtGoal(quote(0, risk('fog', 5, 0), risk('storm', 20, 0)))?.kind).toBe('storm');
  });

  it('tells that more fuel is not needed in good weather', () => {
    expect(texts(0)).toEqual(['The weather lets it land in Vienna at once.']);
    expect(texts(15)).toEqual(['The weather lets it land in Vienna at once. It does not need more fuel than the least.']);
  });

  it('tells what can be on the only runway, in good weather, too', () => {
    const [snow, broken] = [risk('snow', 15, 60), risk('broken', 1, 0)];
    expect(texts(20, snow, broken)).toEqual([
      'With this fuel, it can wait 20 min over Vienna.',
      'In 15 of 100 cases, they clear snow from the only runway. Then it lands there in 60 of 100 flights, otherwise in Brno, which costs up to €1,400 more.',
      'In 1 of 100 cases, a broken plane stands on the only runway. Then it cannot land there and goes to Brno, which costs up to €1,400 more.',
    ]);
    expect(texts(20, risk('snow', 0, 0), broken)[0]).toBe('The weather lets it land in Vienna at once. It hardly ever needs more fuel than the least.');
    expect([quote(0, snow), quote(0, broken), quote(0, risk('fog', 5, 0)), quote(0)].map(needsToWait)).toEqual([true, false, true, false]);
    expect(landsOf(...atGoal(quote(0, risk('fog', 10, 0), snow, broken)))).toBe(83);
  });

  it('tells of a storm at the start first, and of the fire last', () => {
    expect(texts(0, risk('stormAtStart', 100), risk('engineFire', 33, null, 250_000))).toEqual([
      'There is a thunderstorm in Prague then, so it cannot take off. The trip is cancelled then, and you get all your money back.',
      'The weather lets it land in Vienna at once.',
      'On 33 of 100 flights, an engine catches fire. Nobody gets hurt, and you choose what it does. That costs up to €2,500.',
    ]);
  });

  it('does not shout about a small chance', () => {
    const all = riskTexts(quote(0, risk('stormAtStart', 1), risk('fog', 100, 0)), cities);
    expect(all.map((t) => [t.isBad, t.text.slice(0, 20)])).toEqual([[true, 'With this fuel, it c'], [false, 'In 1 of 100 cases, a']]);
  });

  it('offers times to wait that the tank allows, at each speed of the game', () => {
    const at = (kgPerMinute: number) => waitChoices({ leastKg: 590, kgPerMinute }, 1600);
    expect([at(20), at(5), at(120)]).toEqual([[15, 30, 45], [60, 120, 180], [2, 4, 6]]);
  });
});

describe('a closed runway', () => {
  const at = (h: number) => new Date(2027, 0, 1, h).getTime();
  const closed = (more: Partial<ClosedRunway> = {}): ClosedRunway => ({ stop: 'prague-airport', runway: 'prague-b', name: '12/30', kind: 'maintenance', isUsual: false, startsAt: at(8), endsAt: at(16), ...more });
  it('says which one, why, and until when', () => {
    expect(closedText(closed(), 'Prague', true, at(9))).toBe('Runway 12/30 in Prague is closed until 16:00 because of maintenance. All planes use the other one.');
    expect(closedText(closed({ kind: 'snow' }), 'Prague', true, at(7))).toBe('Runway 12/30 in Prague is closed from 08:00 to 16:00 because its snow is being cleared. All planes use the other one.');
    expect(closedText(closed({ kind: 'broken' }), 'Vienna', true, at(9))).toContain('because a broken plane stands on it');
    expect(closedText(closed({ kind: 'parade' }), 'Vienna', true, at(9))).toBe('Runway 12/30 in Vienna is closed until 16:00. All planes use the other one.');
    expect(closedText(closed({ name: '09/27' }), 'Brno', false, at(9))).toBe('The airport of Brno is closed until 16:00 because of maintenance. It has only one runway.');
  });
  it('sends a plane back only if the other airport is the closed one', () => {
    const cities = { start: 'Prague', goal: 'Vienna', other: 'Prague' };
    const brno = closed({ stop: 'brno-airport' });
    expect(flyBackText({ elsewhere: 'prague-airport', closedRunways: [brno] }, 'brno-airport', cities, 'Brno')).toBe('Brno is closed then. If the plane cannot land in Vienna, it flies back to Prague. So it needs more fuel and can carry less.');
    expect([flyBackText({ elsewhere: 'brno-airport', closedRunways: [closed()] }, 'brno-airport', cities, 'Brno'), flyBackText({}, 'brno-airport', cities, 'Brno'), flyBackText({ elsewhere: null, closedRunways: [] }, undefined, cities, 'Brno')]).toEqual([undefined, undefined, undefined]);
    const fog = { risks: [{ kind: 'fog' as const, chance: 100, lands: 0, costsAtMost: 50_000, lateAtMost: 0 }], fuel: { waitsMs: 0 } as FlightQuote['fuel'] };
    expect(riskTexts(fog, cities)[0]!.text).toContain('it cannot land there and flies back to Prague');
    expect(riskTexts(fog, { ...cities, other: 'Brno' })[0]!.text).toContain('it cannot land there and goes to Brno');
  });
});
