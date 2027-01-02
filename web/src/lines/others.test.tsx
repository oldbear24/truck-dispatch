import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { choiceOf, formatAddress, parseAddress } from '../address';
import { lookOfOther } from '../map3d/others';
import type { Line } from './api';
import { findOther, leftText, nearestTo, nextOther, onLine, type Other, otherFacts, otherIn, otherName, otherWay, wayText } from './others';
import { OthersPanel } from './OthersPanel';
import { otherOnLand, type Movement } from './traffic';
import type { LinePart } from './way';
import { wayOf } from './way';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const [now, min] = [new Date(2027, 0, 1, 12).getTime(), 60_000];
const stop = (id: string, name: string) => ({ id, name, place: id, city: id, at: [0, 0] });
const line = (id: string, kind: Line['kind'], more: object = {}) => ({ id, kind, stops: [stop('a', 'East terminal'), stop('b', 'West terminal')], alternate: null, meters: 100_000, points: [[0, 0], [1, 0]], carriers: [], ...more }) as unknown as Line;
const rail = line('rail-2', 'train');
const air = line('air', 'plane', { stops: [stop('prague-airport', 'Prague Airport'), stop('vienna-airport', 'Vienna Airport')], alternate: stop('brno-airport', 'Brno Airport') });
const part = (phase: string, from: number, to: number, a = 0, b = a, more: Partial<LinePart> = {}): LinePart => ({ startsAt: now + from * min, endsAt: now + to * min, fromMeters: a, toMeters: b, phase, off: null, ...more });
const move = (more: Partial<Movement> = {}): Movement => ({ id: 'passenger-0-0-9', kind: 'train', model: 'passenger', look: 3, isBack: false, isPlayer: false, parts: [part('drive', -5, 5, 20_000, 40_000)], ...more });

describe('the others on a line', () => {
  it('have an address, also on the second line', () => {
    const at = otherIn('rail-2', 'passenger-0-0-9');
    for (const path of [`/map?other=${at}`, `/map?other=${at}&ride`, '/map?others']) expect(formatAddress(parseAddress(path))).toBe(path);
    expect(choiceOf(parseAddress(`/map?other=${at}&ride`))).not.toBe(choiceOf(parseAddress(`/map?other=${at}`)));
    const all = new Map([['rail', [move({ look: 1 })]], ['rail-2', [move()]]]);
    expect(findOther(at, [line('rail', 'train'), rail], all)?.movement.look).toBe(3);
    for (const wrong of [undefined, '', 'rail-2', 'rail-9.x', 'rail-2.nobody']) expect(findOther(wrong, [rail], all)).toBeUndefined();
  });
  it('say what they are, and a player only the name of the company', () => {
    expect([move(), move({ model: 'freight' }), move({ kind: 'plane', model: 'airliner' }), move({ kind: 'boat', model: 'barge' }), move({ model: 'new' })].map(otherName)).toEqual(['Passenger train', 'Freight train', 'Passenger plane', 'Barge', 'Train']);
    expect([move({ isPlayer: true, model: 'rail_1', company: 'Boss Trans' }), move({ isPlayer: true, model: 'rail_1' })].map(otherName)).toEqual(['Train of Boss Trans', 'Train of another company']);
  });
  it('go from stop to stop, but a plane is only known near its airport', () => {
    expect([wayText(otherWay(move(), rail)), wayText(otherWay(move({ isBack: true }), rail))]).toEqual(['East terminal to West terminal', 'West terminal to East terminal']);
    const plane = (phase: string, id = 'plane-vienna-airport-16-26') => move({ id, kind: 'plane', model: 'airliner', parts: [part(phase, -1, 1)] });
    expect([plane('descent'), plane('queue'), plane('landing', 'plane-brno-airport-1-2')].map((m) => wayText(otherWay(m, air)))).toEqual(['To Vienna Airport', 'From Vienna Airport', 'To Brno Airport']);
    // Nobody knows where it goes, so the page does not say so.
    expect(['climb', 'takeOff', 'taxiOut'].map((p) => otherFacts(plane(p), air, now, 4, null).does)).toEqual(['Climbs away from Vienna Airport', 'Takes off at Vienna Airport', 'Drives to the runway']);
    expect(otherFacts(plane('approach'), air, now, 4, null).does).toBe('Will land soon at Vienna Airport');
    expect(leftText(plane('descent'), air, now)).toBeNull();
    expect(wayText(otherWay({ ...plane('cruise', 'trip-4'), isPlayer: true }, air))).toBe('Prague Airport to Vienna Airport');
  });
  it('say what they do, how far it still is and when they are there', () => {
    expect(otherFacts(move({ arrivesAt: now + 40 * min }), rail, now, 4, null)).toMatchObject({ does: 'Drives to West terminal', kmh: 30, isMoving: true, arrivesAt: now + 40 * min });
    expect(leftText(move(), rail, now)).toBe('70 km');
    expect(leftText(move({ isBack: true }), rail, now)).toBe('30 km');
    const waits = move({ parts: [part('passing', -1, 2, 30_000, 30_000, { stay: { kind: 'passing', where: 'Melk' } })] });
    expect(otherFacts(waits, rail, now, 4, null)).toMatchObject({ does: 'Lets a faster train pass near Melk, until 12:02', kmh: 0, isMoving: false });
    // An older server does not say when it arrives.
    expect(otherFacts(move(), rail, now, 4, null).arrivesAt).toBeNull();
    expect(otherFacts(move({ parts: [part('unloading', -1, 5, 100_000)], arrivesAt: now + 5 * min }), rail, now, 4, null)).toMatchObject({ does: 'Stands at West terminal', arrivesAt: null });
  });
  it('stand in a list, players first and those that wait last', () => {
    const list = [move({ id: 'w', parts: [part('passing', -1, 1, 5, 5, { stay: { kind: 'passing', where: 'Melk' } })] }), move({ id: 'm' }), move({ id: 'p', isPlayer: true }), move({ id: 'later', parts: [part('drive', 2, 3)] })];
    expect(onLine(list, now).map((m) => m.id)).toEqual(['p', 'm', 'w']);
    const html = renderToStaticMarkup(<OthersPanel lines={[rail]} traffic={new Map([['rail-2', list]])} other={undefined} isGone={false} quick={4} now={now} />);
    expect(html.split('<li>').length - 1).toBe(3);
    expect(html).toContain('/map?other=rail-2.m');
  });
  it('have a page with the ride, and nothing that belongs to their owner', () => {
    const html = renderToStaticMarkup(<OthersPanel lines={[rail]} traffic={new Map()} other={{ line: rail, movement: move({ isPlayer: true, model: 'rail_1', company: 'Boss Trans', arrivesAt: now + 40 * min }) }} isGone={false} quick={4} now={now} />);
    expect(html).toMatch(/Train of Boss Trans.*12:40, in 40 min.*70 km.*Ride along/);
    expect(html.replace(/<[^>]*>/g, ' ')).not.toMatch(/€|load|order|crew/i);
  });
  it('offer the next one of the same kind, for as long as possible', () => {
    const other = (on: Line, id: string, until: number): Other => ({ line: on, movement: move({ id, parts: [part('drive', -1, until)] }) });
    const gone = other(rail, 'gone', 0);
    const all = [gone, other(rail, 'short', 2), other(rail, 'long', 30), other(line('rail', 'train'), 'elsewhere', 90), other(air, 'plane', 99)];
    expect(nextOther(all, now, gone)?.movement.id).toBe('long');
    expect(nextOther(all.slice(3), now, gone)?.movement.id).toBe('elsewhere');
    expect(nextOther([gone, all[4]!], now, gone)).toBeUndefined();
  });
  it('are found with a click near by', () => {
    const list = [{ id: 1, at: { x: 0, y: 0 } }, { id: 2, at: { x: 10, y: 0 } }];
    expect([nearestTo(list, { x: 8, y: 0 })?.id, nearestTo(list, { x: 40, y: 0 })]).toEqual([2, undefined]);
  });
  it('have names of their own on the land, and a whole model for who rides along', () => {
    const way = wayOf([[0, 0], [1, 0]], 100_000);
    expect(otherOnLand(move(), way, now, 'rail').id).not.toBe(otherOnLand(move(), way, now, 'rail-2').id);
    expect([lookOfOther('train', 'freight', 1).model, lookOfOther('plane', 'airliner', 1).model, lookOfOther('boat', 'river_2', 1).model, lookOfOther('boat', 'unknown', 1).model]).toEqual(['rail_2', 'air_2', 'river_2', 'river_1']);
  });
});
