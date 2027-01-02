import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Call, RoutePoint, ServiceJob, ServiceTruck, Truck, Yard } from '../api';
import { lineName } from '../panels/Bank';
import { NextTruck } from '../yards/PlotPanel';
import { CallCard } from './CallCard';
import { CallOffer } from './CallOffer';
import { callsToAnswer, callTitle, doesText, freeFor, helpedText, isAtHome, keepsOf, openCalls, positionOf, stageOf, whyNobody } from './service';
import { ServiceStation } from './ServiceStation';

const minute = 60_000;
const now = new Date().setHours(12, 0, 0, 0);
const job: ServiceJob = { kind: 'stranger', truckId: null, vehicle: 'camper', cause: 'flat_tyre', near: 'Louny', routeId: 'r', startsAt: now, thereAt: now + 10 * minute, readyAt: now + 20 * minute, backAt: now + 30 * minute, pays: 6_600, costs: 2_300 };
const truck = (more: Partial<ServiceTruck> = {}): ServiceTruck => ({ id: 4, yardId: 1, companyId: 1, companyName: 'Novak', name: 'Helper', city: 'prague', helpsOthers: true, job: null, callsLeft: 3, moreCallsAt: now + 60 * minute, callsText: '3 more calls today.', ...more });
const call = (more: Partial<Call> = {}): Call => ({ id: 9, yardId: 1, cause: 'flat_tyre', vehicle: 'camper', near: 'Louny', lon: 13.8, lat: 50.35, routeId: 'r', km: 48, driveMinutes: 40, workMinutes: 40, pays: 6_600, costs: 2_300, until: now + 20 * minute, takes: 12 * minute, ...more });
const fleet = [{ id: 7, name: 'Božena', companyId: 1, companyName: 'Novak' }, { id: 8, name: 'Karel', companyId: 2, companyName: 'Tauern Express' }] as Truck[];

describe('a service truck', () => {
  it('drives there, works, and drives the same road back', () => {
    const road: RoutePoint[] = [[10, 50, 0], [11, 50, 100]];
    expect([-1, 5, 15, 25, 31].map((m) => stageOf(job, now + m * minute))).toEqual(['ready', 'goes', 'works', 'returns', 'home']);
    expect([-1, 5, 15, 25, 31].map((m) => positionOf(job, road, now + m * minute)[0])).toEqual([10, 10.5, 11, 10.5, 10]);
  });

  it('stands in the yard until it sets off, and from the moment when it is back', () => {
    expect([-1, 0, 5, 15, 25, 29.9, 30, 40].map((m) => isAtHome(truck({ job }), now + m * minute))).toEqual([true, false, false, false, false, false, true, true]);
    expect(isAtHome(truck(), now)).toBe(true);
  });

  it('says what it does and whom it helps', () => {
    expect(doesText(truck({ job }), now + 5 * minute, fleet, 1)).toBe('Drives to a camper near Louny. There at 12:10.');
    expect(doesText(truck({ job }), now + 15 * minute, fleet, 1)).toBe('Helps a camper with a flat tyre near Louny. Ready at 12:20.');
    expect(doesText(truck({ job }), now + 25 * minute, fleet, 1)).toBe('Drives home after helping a camper near Louny.');
    expect(doesText(truck({ job }), now + 40 * minute, fleet, 1)).toBe('Stands in the yard and has nothing to do.');
    expect([7, 8, 99].map((truckId) => helpedText({ kind: 'own', truckId, vehicle: null }, fleet, 1))).toEqual(['Božena', 'Karel of Tauern Express', 'a truck']);
  });
});

describe('a call', () => {
  it('needs a free service truck of the same yard that still has time today', () => {
    expect(freeFor(call(), [truck({ job }), truck({ id: 5, callsLeft: 1 }), truck({ id: 6, callsLeft: 2 })], now)?.id).toBe(6);
    expect(freeFor(call(), [truck({ yardId: 2 }), truck({ callsLeft: 0 }), truck({ helpsOthers: null, callsLeft: null })], now)).toBeNull();
    expect(whyNobody(call(), [truck({ job })], now)).toBe('Helper is away, and back at 12:30.');
    expect(whyNobody(call(), [truck({ job })], job.backAt)).toBeNull();
    expect(whyNobody(call(), [truck({ callsLeft: 0 })], now)).toBe('No service truck can go there now.');
    // The switch is only about other companies.
    expect(freeFor(call(), [truck({ helpsOthers: false })], now)?.id).toBe(4);
  });

  it('counts for the badge only while it waits and somebody can go', () => {
    expect(openCalls([call({ id: 1 }), call({ id: 2, until: now + minute }), call({ id: 3, until: now })], now).map((c) => c.id)).toEqual([2, 1]);
    expect(callsToAnswer({ trucks: [truck()], calls: [call(), call({ id: 10, until: now - 1 })] }, now)).toBe(1);
    expect(callsToAnswer({ trucks: [truck({ job })], calls: [call()] }, now)).toBe(0);
  });

  it('shows what is left after the drive, and when all is over', () => {
    expect(keepsOf(call())).toBe(4_300);
    expect([call(), call({ vehicle: 'spaceship', cause: 'lights' })].map(callTitle)).toEqual(['Camper with a flat tyre', 'Somebody with broken lights']);
    const html = renderToStaticMarkup(<CallOffer call={call()} trucks={[truck()]} speed={4} now={now} />);
    expect(html).toContain('Pays €66, and the drive costs €23.');
    expect(html).toContain('<b>You keep €43</b>');
    expect(html).toContain('12:12, 48 km');
    expect(html).toContain('12:32'); // 12 minutes there, 10 of work and 10 back
    expect(html).toContain('Send Helper');
    expect(renderToStaticMarkup(<CallOffer call={call()} trucks={[truck({ job })]} speed={4} now={now} />)).not.toContain('<button');
  });
});

describe('the workshop', () => {
  const html = (trucks: ServiceTruck[], calls: Call[] = []) => renderToStaticMarkup(<ServiceStation yard={1} service={{ trucks, calls }} everybody={fleet} companyId={1} speed={4} now={now} balance={0} />);

  it('lists the calls of its yard and its service trucks', () => {
    const text = html([truck(), truck({ id: 5, yardId: 2, name: 'Elsewhere' })], [call(), call({ id: 10, yardId: 2, near: 'Far away' })]);
    expect(text).toContain('Camper with a flat tyre');
    expect(text).toContain('3 more calls today.');
    expect(text).not.toMatch(/Elsewhere|Far away/);
    expect(html([])).toBe('');
  });

  it('says when it has done enough for today', () => {
    const tired = truck({ callsLeft: 0, callsText: 'The mechanic has done enough for today. New calls come after midnight.' });
    expect(html([tired])).toContain('New calls come after midnight. That is at 13:00, in 1 h.');
    expect(html([tired, truck({ id: 5 })])).toContain('The next call comes soon.');
  });
});

it('leads from Home to the workshop only when somebody can be sent', () => {
  const yard = { id: 1, city: 'prague', isHome: true, plots: [{ plot: 2, kind: 'workshop', level: 1, site: null }] } as unknown as Yard;
  const card = (trucks: ServiceTruck[]) => renderToStaticMarkup(<CallCard service={{ trucks, calls: [call()] }} yards={[yard]} now={now} />);
  expect(card([truck()])).toContain('href="/?plot=2"');
  expect(card([truck({ job })])).toBe('');
});

it('compares a building with one more truck, quietly', () => {
  const line = (nextTruck: { price: number; brings: number } | null) => renderToStaticMarkup(<NextTruck catalogue={{ nextTruck, billDays: 7 }} />);
  expect(line({ price: 145_000, brings: 238_000 })).toContain('One more truck brings you about €2,380 every 7 game days.');
  expect(line(null)).toBe('');
});

it('names the lines of the bank about yards', () => {
  const name = (kind: Parameters<typeof lineName>[0]['kind'], amount: number, yard: string | null = null) => lineName({ kind, amount, yard });
  expect([name('service_job', 4_300, 'prague'), name('land', -5), name('land', 5), name('building', -5), name('building', 5), name('decoration', -5), name('decoration', -5, 'prague'), name('yard', 5)]).toEqual(
    ['Work of your service truck', 'Land for a yard', 'Money back for a yard', 'Building in the yard', 'Money back for a building', 'Parts and paint', 'Decoration of the yard', 'Bill for your buildings']);
});
