import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Draft, DraftStepView, Leg, NextLoad, PlanStep, Quote, Segment, StepTime, Truck } from '../api';
import { blocksOf, restsOf } from '../board/blocks';
import { canTake, endOf, fitOf, mostNext, nextLoads, stepsOf, visibleCities, waitsForStep, whereabouts } from '../fleet';
import { clock } from '../format';
import type { Names } from '../names';
import { isFree } from '../people/crew';
import { endsAt, goalsText, standsText, truckState, whenReady, whereNext } from '../text';
import { cancelledText } from '../happenings';
import { TruckCard } from '../map/TruckCard';
import { DayPlan, nextAt } from './DayPlan';
import { fitTo, piecesOf } from './PlanLine';
import { CancelStep, RestBefore } from './steps';
import type { Item } from './desk';
import { toField } from './WhenField';
import { lastRestText, leftText, reasonText, spanText, spareText, stepTitle, unseenText } from './words';

const hour = 3_600_000;
const now = new Date().setHours(12, 0, 0, 0);
const names: Names = { city: (id) => id.charAt(0).toUpperCase() + id.slice(1), place: () => undefined };
const legs = (loaded: boolean): Leg[] => [{ fromPlace: null, toPlace: null, routeId: 'r', meters: 100_000, loaded }];
const drive = (from: number, to: number): Segment => ({ kind: 'drive', leg: 0, startsAt: from, endsAt: to, driveFrom: 0, driveTo: 0 });
const costs = { fuel: 4_000, tolls: 0, wages: 0, upkeep: 0, fines: 0, service: 0, dispatcher: 0 };

const step = (kind: 'load' | 'drive', to: string, from: number, till: number, more: Partial<PlanStep> = {}): PlanStep => ({
  step: `s-${to}`, kind, freightId: kind === 'load' ? to.length * 7 : 0, from: 'dresden', to, legs: legs(kind === 'load'), segments: [drive(from, till)], cargo: kind === 'load' ? 'paper' : '', tonnes: kind === 'load' ? 9 : 0,
  // The server gives a drive a deadline long ago.
  dueAt: kind === 'load' ? till + 2 * hour : -62_135_596_800_000, meters: 100_000, reward: 30_000, income: kind === 'load' ? 30_000 : 0, profit: kind === 'load' ? 9_000 : -5_000, costs, departsAt: from, arrivesAt: till, cancelFee: kind === 'load' ? 5_000 : 0,
  restsUntil: null, opensMarket: kind === 'load', time: null, ...more,
});
const base = { id: 1, number: 1, type: 'truck', name: 'Božena', companyId: 7, cityId: 'dresden', placeId: null, trip: null, next: null, afterNext: null, driver: { id: 1, name: 'You', readyAt: 0 }, own: { isPlanned: false }, steps: [] } as unknown as Truck;
const plan = [step('load', 'kiel', now + 5 * hour, now + 9 * hour, { restsUntil: now + 5 * hour }), step('drive', 'brno', now + 9 * hour, now + 11 * hour)];
const waiting = { ...base, steps: plan, next: plan[0] } as Truck;

describe('a truck that waits in a city for its plan', () => {
  it('says so wherever a vehicle says what it does', () => {
    expect(truckState(waiting, now, names)).toBe(`Waits in Dresden until ${clock(now + 5 * hour)}, then to Kiel`);
    expect(whenReady(waiting, now)).toBe(clock(now + 5 * hour));
    expect(standsText(waiting, names)).toBe('Next: paper, 9 t');
    expect(whereNext(waiting, names)).toBe(`Waits in Dresden until ${clock(now + 5 * hour)}, and goes on to Kiel and Brno`);
    expect([goalsText(waiting, names), endsAt(waiting, names)]).toEqual(['Kiel and Brno', 'in Brno']);
    expect(truckState(base, now, names)).toBe('Waits in Dresden');
  });

  it('has a plan on its card on the map, also when it only begins with an empty drive', () => {
    const card = (truck: Truck) => renderToStaticMarkup(<TruckCard truck={truck} isMine now={now} balance={100_000} isFollowing={false} onFollow={() => {}} onClose={() => {}} />);
    const empty = { ...base, steps: [step('drive', 'brno', now + hour, now + 3 * hour)], next: null } as Truck;
    expect(card(empty)).toMatch(/<dt>Next<\/dt><dd>[^<]+<\/dd>/); // the names of cities come from the page around it
    expect(card(empty)).not.toContain('Find a load');
    expect(card(base)).toContain('Find a load');
    expect(card(base)).not.toContain('<dt>Next</dt>');
  });

  it('takes no other order before, but one more load after everything', () => {
    expect(waitsForStep(waiting)?.to).toBe('kiel');
    expect(isFree(waiting)).toBe(false);
    expect(fitOf(waiting, { to: 'prague' }, null)).toEqual({ kind: 'waits', until: now + 5 * hour });
    const load = { vehicle: 'truck', from: 'brno', to: 'kiel' } as Parameters<typeof fitOf>[1] extends infer O ? O extends { freight: infer F } ? F : never : never;
    expect(fitOf(waiting, { freight: load }, null)).toMatchObject({ kind: 'next', at: now + 11 * hour });
    const full = { ...waiting, steps: [plan[0]!, step('load', 'brno', 1, 2), step('load', 'ulm', 2, 3)] } as Truck;
    expect(canTake(fitOf(full, { freight: load }, null))).toBe(false);
    expect([mostNext(base), mostNext({ ...base, steps: undefined })]).toEqual([3, 2]);
  });

  it('shows no loads of a goal whose market is not open', () => {
    expect([...visibleCities([waiting])]).toEqual(['dresden', 'kiel']);
    expect(endOf(waiting)).toMatchObject({ city: 'brno', at: now + 11 * hour });
    expect(whereabouts([waiting])).not.toBe(whereabouts([{ ...waiting, steps: [plan[0]!] }]));
  });

  it('has its rest and its empty drive on the board', () => {
    const blocks = blocksOf(waiting);
    expect(blocks.map((b) => [b.id, b.lateBy])).toEqual([[28, 0], ['step-s-brno', 0]]);
    expect(restsOf(waiting, now)).toEqual([{ startsAt: now, endsAt: now + 5 * hour }]);
  });

  it('knows an older server, which sends only two loads', () => {
    const next = { freightId: 5, to: 'kiel', legs: legs(true), cargo: 'paper', tonnes: 3 } as NextLoad;
    const old = { ...base, steps: undefined, next, afterNext: null } as Truck;
    expect(stepsOf(old)).toMatchObject([{ freightId: 5, kind: 'load', opensMarket: true }]);
    expect(nextLoads(old)).toEqual([next]);
    expect(waitsForStep({ ...base, steps: null })).toBeNull();
  });
});

describe('what goes back', () => {
  it('has its price and everything after it on the button', () => {
    const html = (s: PlanStep) => renderToStaticMarkup(<CancelStep truck={waiting} step={stepsOf({ ...waiting, steps: [s, ...plan.filter((p) => p !== s)] })[0]!} onCancelled={() => {}} />);
    expect(html(plan[0]!)).toContain('Cancel this load, costs €50');
    expect(html(plan[0]!)).toContain('The empty drive to');
    const last = renderToStaticMarkup(<CancelStep truck={waiting} step={stepsOf(waiting)[1]!} onCancelled={() => {}} />);
    expect(last).toContain('Cancel this drive, costs nothing');
  });

  it('says what is left', () => {
    expect(cancelledText(waiting, plan[1]!, names)).toMatchObject({ title: 'Božena has only 1 next load now', detail: 'The empty drive is out of its plan. That is free.' });
    expect(cancelledText(waiting, plan[0]!, names)).toMatchObject({ title: 'Božena has no next load now', amount: '−€50' });
  });

  it('offers to end a rest only where there is one', () => {
    const rest = (s: PlanStep, canAdd = false) => renderToStaticMarkup(<RestBefore truck={waiting} step={stepsOf({ ...waiting, steps: [s] })[0]!} canAdd={canAdd} />);
    expect(rest(plan[0]!)).toContain('End the rest');
    expect(rest(plan[1]!, true)).toContain('Rest before it');
    // Somebody who does not plan ahead sees nothing new.
    expect(rest(plan[1]!)).toBe('');
  });
});

const time = (spareMs: number, reason: StepTime['reason'] = null): StepTime => ({ spareMs, reason, parts: { emptyMs: 0, loadingMs: 0, drivingMs: 0, breaksMs: 0, restsMs: 0, workshopMs: 0, otherMs: 0 } });
const quote = (to: string, from: number, till: number, profit = 9_000): Quote => ({ from: 'dresden', to, legs: legs(true), segments: [drive(from, till)], departsAt: from, arrivesAt: till, meters: 100_000, income: 30_000, penalty: 0, costs, profit }) as unknown as Quote;
const load: DraftStepView = { kind: 'load', freightId: 3, load: { from: 'dresden', to: 'kiel', fromPlace: 'a', toPlace: 'b', cargo: 'paper', tonnes: 9, reward: 30_000, dueAt: now + 6 * hour, trailer: 'curtain' }, state: 'ok', why: null, plan: quote('kiel', now, now + 7 * hour), time: time(-hour, { what: 'pause', step: 3, ms: 5 * hour }) };
const rest: DraftStepView = { kind: 'rest', until: now + 20 * hour, state: 'ok', why: null, plan: null, time: null };
const items = (...views: DraftStepView[]): Item[] => views.map((view, key) => ({ key, step: view, view }));

describe('the line of the day', () => {
  it('has every step with its number, first the booked ones', () => {
    const pieces = piecesOf(waiting, items({ ...load, plan: quote('kiel', now + 11 * hour, now + 12 * hour) }, rest), names, now);
    expect(pieces.map((p) => [p.look, p.n, p.name, p.lateBy > 0])).toEqual([['rest', null, 'Rest', false], ['booked', 1, 'Kiel', false], ['booked', 2, 'Brno', false], ['draft', 3, 'Kiel', true], ['rest', 4, 'Rest', false]]);
  });

  it('fits the trips into the picture, and lets a long rest run out of it', () => {
    const trips = [{ look: 'draft' as const, endsAt: now + 6 * hour }];
    expect(fitTo([...trips, { look: 'rest', endsAt: now + 40 * hour }], now, 1000)).toBe(fitTo(trips, now, 1000));
    expect(fitTo(trips, now, 1000) * 6).toBeLessThan(1000);
    expect(fitTo([{ look: 'draft', endsAt: now + 90 * hour }], now, 300)).toBe(28);
  });
});

describe('the words of the plan', () => {
  it('say how late a load is, and why', () => {
    expect([spareText(time(-61 * 60_000)), spareText(time(2 * hour)), spareText(time(900 * 24 * hour))]).toEqual(['1 h 1 min late', '2 h to spare', 'No hurry']);
    expect(reasonText(time(2 * hour))).toBeNull();
    expect(reasonText(load.time!)).toBe('Mostly because of the rest before step 4, which takes 5 h.');
    expect(reasonText(time(-1, { what: 'trip', step: null, ms: hour }))).toBe('Mostly because the trip that it is on now still takes 1 h.');
    for (const what of ['before', 'empty', 'rests', 'breaks', 'loading', 'workshop', 'other', 'road'] as const) expect(reasonText(time(-1, { what, step: 1, ms: hour }))).toMatch(/1 h/);
  });

  it('name each step, and what it leaves', () => {
    expect([stepTitle(load, names), stepTitle({ kind: 'drive', to: 'brno' }, names), stepTitle({ kind: 'load', freightId: 9 }, names)]).toEqual(['Dresden to Kiel', 'Empty to Brno', 'A load']);
    expect([leftText('load', 1_600), leftText('load', -1_600), leftText('drive', -4_300)]).toEqual(['€16 left', 'Loses €16', 'Costs €43']);
  });

  it('name the day only once', () => {
    const later = now + 72 * hour;
    expect(spanText(later, later + hour)).toBe(`${clock(later)} to 13:00`);
    expect(spanText(later, later + 24 * hour)).toBe(`${clock(later)} to ${clock(later + 24 * hour)}`);
  });

  it('are true about a rest at the end', () => {
    expect(lastRestText(base)).toMatch(/does not count/);
    const planned = { ...base, own: { isPlanned: true } as Truck['own'] };
    expect(lastRestText(planned)).toMatch(/dispatcher/);
    // Without a trip, nothing of the draft can be booked.
    expect(lastRestText(planned, false)).toMatch(/does not count/);
  });

  it('say why no loads are to be seen where the plan ends', () => {
    const drafted = (...kinds: ('load' | 'drive')[]) => kinds.map((kind) => (kind === 'load' ? { kind, freightId: 1 } : { kind, to: 'kiel' }));
    expect(unseenText(base, drafted('load'), 'kiel', names)).toBe('You see the loads of Kiel as soon as this is booked.');
    expect(unseenText(base, drafted('load', 'load', 'load'), 'kiel', names)).toBe('You see the loads of Kiel when a load before this one has started.');
    expect(unseenText(base, drafted('load', 'drive'), 'kiel', names)).toBe('You see the loads of Kiel when Božena is on its way there.');
  });

  it('find the next morning, and write a moment into its field', () => {
    expect(new Date(nextAt(7, now)).getHours()).toBe(7);
    expect(nextAt(7, now) - now).toBe(19 * hour);
    expect(new Date(toField(now + 90_000 * 60)).getTime()).toBe(now + 90_000 * 60);
  });
});

describe('the page of the plan', () => {
  const sum = { income: 30_000, costs: 21_000, profit: 9_000, meters: 100_000, emptyMeters: 10_000, startsAt: now, endsAt: now + 7 * hour, to: 'kiel', late: 1, spareMs: -hour };
  const draft = (steps: DraftStepView[], why: string | null = null): Draft => ({ truckId: 1, version: 4, steps, why, booked: 0, room: 3, sum, all: sum });
  const page = (steps: DraftStepView[], more: object = {}, why: string | null = null) => renderToStaticMarkup(
    <DayPlan truck={base} cities={[]} homeCity="dresden" speed={4} now={now} isPhone={false} onCancelled={() => {}}
      plan={{ draft: draft(steps, why), items: items(...steps), error: null, note: null, isBusy: false, isBooking: false, reload: async () => {}, add() {}, remove() {}, replace() {}, move() {}, clear() {}, clean() {}, book: async () => true, ...more }} />,
  ).replace(/<svg.*?<\/svg>/gs, '');

  it('shows the numbers of the server, and never its own', () => {
    const html = page([load]);
    for (const text of ['€90 left', 'pays €300, fuel €40', '1 h late', 'Mostly because of the rest before step 4', 'Left for you', '€90', '1 load']) expect(html).toContain(text);
  });

  it('can be used without a mouse, and names every button', () => {
    const html = page([load, rest]);
    for (const label of ['Move step 1 up', 'Move step 1 down', 'Take step 2 out: Rest until']) expect(html).toContain(label);
    expect(html).toMatch(/aria-label="Move step 1 up[^"]*"[^>]*aria-disabled="true"/);
  });

  it('says which load is gone, and what the server has answered', () => {
    const html = page([{ ...load, state: 'gone', why: 'this freight is no longer available', plan: null, time: null }], { note: 'Nothing was booked, because of step 1: this freight is no longer available.' });
    expect(html).toContain('This load is gone. Somebody else has it, or the offer ran out.');
    expect(html).toMatch(/role="alert"[^>]*>Nothing was booked, because of step 1/);
    // It stands right above the button that was pressed, and that button could only fail again.
    expect(html.indexOf('Nothing was booked')).toBeGreaterThan(html.indexOf('Customers pay'));
    expect(html).toMatch(/>Take it out<\/button>/);
    expect(html).toMatch(/aria-disabled="true"[^>]*>Book it all/);
  });

  it('names what stops the draft before anybody has pressed the button', () => {
    const [gone, full]: DraftStepView[] = [{ ...load, state: 'gone', why: 'x', plan: null, time: null }, { ...load, freightId: 4, state: 'tooMany', why: 'y' }];
    const html = page([gone!, load, full!]);
    expect(html).toMatch(/role="alert"[^>]*>Steps 1 and 3 cannot be booked now\./);
    expect(html).toContain('Take 2 steps out');
    // Some reasons of the server are whole sentences already.
    expect(page([{ ...load, state: 'impossible', why: 'this needs a trailer. One stands in Kiel.', plan: null, time: null }])).toContain('>This needs a trailer. One stands in Kiel.<');
    expect(page([load])).not.toMatch(/role="alert"|cannot be booked/);
    expect(page([load])).toMatch(/aria-disabled="false"[^>]*>Book it all/);
  });

  it('offers a rest at home only to somebody who gets something from it', () => {
    const at = (cityId: string, isPlanned: boolean, steps: DraftStepView[]) => renderToStaticMarkup(
      <DayPlan truck={{ ...base, cityId, own: { isPlanned } as Truck['own'] }} cities={[]} homeCity="dresden" speed={4} now={now} isPhone={false} onCancelled={() => {}}
        plan={{ draft: { ...draft(steps), all: { ...sum, to: cityId } }, items: items(...steps), error: null, note: null, isBusy: false, isBooking: false, reload: async () => {}, add() {}, remove() {}, replace() {}, move() {}, clear() {}, clean() {}, book: async () => true }} />);
    expect(at('dresden', false, [load])).not.toMatch(/Stay in|Home to/);
    expect(at('dresden', true, [])).not.toMatch(/Stay in|Home to/);
    expect(at('dresden', true, [load, rest])).not.toMatch(/Stay in|Home to/);
    expect(at('dresden', true, [load])).toMatch(/Stay in .* until .*07:00/);
    expect(at('kiel', false, [])).toMatch(/>Home to [^<>]*[a-z]<\/button>/);
    expect(at('kiel', true, [])).toMatch(/Home to .* until .*07:00/);
  });

  it('books no rest alone', () => {
    expect(page([rest])).toMatch(/aria-disabled="true"[^>]*>Book it all/);
  });

  it('books nothing while it works out the numbers, or without a driver', () => {
    expect(page([load], { isBusy: true })).toMatch(/aria-disabled="true"[^>]*>Working it out…/);
    const html = page([], {}, 'nobody drives this vehicle');
    expect(html).toContain('Nobody drives this vehicle.');
    expect(html).not.toContain('Drive empty to');
  });
});
