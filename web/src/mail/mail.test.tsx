import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DriverMessage, Option, Truck } from '../api';
import { MailCard } from './MailCard';
import { MailDrawer } from './MailDrawer';
import type { Mail } from './useMail';
import { countText, decidedText, headline, inOrder, isWaiting, newMessageText, nameOfOption, newQuestions, optionText, strengthsOf, timeText } from './words';

const minute = 60_000;
const now = new Date().setHours(12, 0, 0, 0);
const quick: Option = { id: 'quick', price: 28_000, arrivesAt: now + 60 * minute, isLate: false, profit: 41_200 };
const cheap: Option = { id: 'cheap', price: 12_000, arrivesAt: now + 90 * minute, isLate: true, profit: -4_000 };
const wait: Option = { id: 'wait', price: 0, arrivesAt: now + 60 * minute, isLate: false, profit: 41_200 };
const tyre: DriverMessage = {
  id: 7, at: now - 6 * minute, truckId: 3, truckName: 'Božena', driver: { id: 2, name: 'Marta', face: 4, age: 52 }, kind: 'breakdown', cause: 'flat_tyre', text: 'A tyre is flat. It was not my fault.',
  near: 'Bautzen', isOpen: true, until: now + 24 * minute, options: [quick, cheap], answer: null, isRead: false,
};
const jam: DriverMessage = { ...tyre, id: 8, kind: 'trouble', cause: 'jam', until: now + 3 * minute, options: [wait, { ...wait, id: 'around' }] };
const radio: DriverMessage = { ...tyre, id: 10, kind: 'radio', cause: 'weight_check', near: 'Niemodlin', hasWay: true, options: [wait, { ...wait, id: 'around' }] };
const closed: DriverMessage = { ...tyre, id: 11, kind: 'closed', cause: 'power_cut', isOpen: false, options: [] };
const old: DriverMessage = { ...tyre, id: 9, isOpen: false, options: [], answer: 'cheap', isRead: true };

describe('a message of a driver', () => {
  it('waits for an answer only until its time runs out', () => {
    expect([now, tyre.until].map((t) => isWaiting(tyre, t))).toEqual([true, false]);
    expect(inOrder([old, jam, tyre], now).map((m) => m.id)).toEqual([8, 7, 9]);
    expect(inOrder([old, jam, tyre], now + 5 * minute).map((m) => m.id)).toEqual([7, 9, 8]);
  });

  it('says what has happened, how much time is left, and what happens without an answer', () => {
    expect([tyre, jam].map(headline)).toEqual(['Božena has a flat tyre', 'Traffic jam ahead of Božena']);
    expect(timeText(tyre, now)).toBe('You have 24 min to answer, until 12:24. After that, the cheap service truck comes by itself.');
    expect(timeText(jam, now)).toMatch(/there is no way around it, and the truck waits\.$/);
    expect(timeText({ ...jam, options: [wait] }, now)).toBe('There is no other road, so the truck has to wait.');
    expect(newMessageText(tyre)).toMatchObject({ truck: 3, title: 'Božena has a flat tyre', links: [{ text: 'Answer', to: 'messages' }] });
  });

  it('tells what each answer does to the trip', () => {
    expect([quick, cheap].map(optionText)).toEqual([{ arrives: 'Arrives 13:00, in time', earns: 'The trip earns €412' }, { arrives: 'Arrives 13:30, late', earns: 'The trip loses €40' }]);
  });

  it('names up to four ways out of a breakdown, and what is best about each', () => {
    const own: Option = { ...quick, id: 'own', price: 3_400, arrivesAt: quick.arrivesAt + minute, serviceTruck: { id: 4, companyId: 1, name: 'Helper', comesAt: now } };
    const neighbour: Option = { ...quick, id: 'neighbour', price: 6_100, arrivesAt: quick.arrivesAt + 2 * minute, serviceTruck: { id: 5, companyId: 8, name: 'Rescue 1', comesAt: now } };
    const names = (id: number) => (id === 8 ? 'Tauern Express' : undefined);
    expect([quick, cheap, own, neighbour].map((o) => nameOfOption('breakdown', o, names))).toEqual(['Quick service truck', 'Cheap service truck', 'Helper from your yard', 'Help from Tauern Express']);
    expect(nameOfOption('breakdown', neighbour, () => undefined)).toBe('Help from another company');
    expect([...strengthsOf('breakdown', [quick, cheap, own, neighbour])]).toEqual([['quick', 'Soonest'], ['own', 'Cheapest']]);
    expect([...strengthsOf('breakdown', [quick, { ...own, arrivesAt: quick.arrivesAt }, cheap])]).toEqual([['quick', 'Soonest'], ['own', 'Soonest and cheapest']]);
    expect(strengthsOf('breakdown', [quick, { ...quick, id: 'cheap' }]).size).toBe(0);
    expect(strengthsOf('radio', [quick, cheap]).size).toBe(0);
    expect(decidedText({ kind: 'breakdown', answer: 'own' }, own, 'Helper from your yard')).toBe('Decided: Helper from your yard, €34');
    expect(decidedText({ kind: 'breakdown', answer: 'neighbour' })).toBe('Decided: help from another company');
  });

  it('keeps what was decided', () => {
    expect(decidedText({ kind: 'breakdown', answer: 'quick' }, quick)).toBe('Decided: quick service truck, €280');
    expect(decidedText({ kind: 'trouble', answer: 'around' })).toBe('Decided: take another road');
    expect((['breakdown', 'trouble'] as const).map((kind) => decidedText({ kind, answer: null, hasWay: true }))).toEqual(['Nobody answered, so the cheap service truck came', 'Nobody answered, so the truck waits there']);
    expect(decidedText({ kind: 'trouble', answer: null, hasWay: false })).toBe('There is no other road, so the truck waits there');
  });

  it('is honest about a warning from the radio', () => {
    expect([radio, closed].map(headline)).toEqual(['Weight check ahead of Božena', 'Power cut at a stop of Božena']);
    expect(timeText(radio, now)).toMatch(/After that, the truck drives on\.$/);
    expect(timeText({ ...radio, options: [wait] }, now)).toBe('There is no other road, so the truck drives on.');
    expect([decidedText({ kind: 'radio', answer: 'wait' }), decidedText({ kind: 'radio', answer: null, hasWay: true }), decidedText(closed)]).toEqual(['Decided: drive on', 'Nobody answered, so the truck drives on', 'Power cut. There is nothing to decide.']);
  });

  it('is news when it can be answered, also if it came a moment before', () => {
    const later = { ...jam, isOpen: false };
    expect(newQuestions([later, tyre], new Set([7]))).toEqual([]);
    expect(newQuestions([radio, jam, tyre, old], new Set([7])).map((m) => m.id)).toEqual([8, 10]);
  });

  it('is counted for the button', () => {
    expect([countText(0, 0), countText(1, 0), countText(2, 3)]).toEqual(['Messages of your drivers', 'Messages of your drivers, 1 needs an answer', 'Messages of your drivers, 2 need an answer, 3 new']);
  });
});

describe('the messages on the page', () => {
  const nothing = () => {};
  const mail = (list: DriverMessage[] | null, more: Partial<Mail> = {}): Mail => ({ list, error: null, reload: nothing, markRead: nothing, answers: new Map(), onAnswered: nothing, near: () => undefined, open: 0, unread: 0, ...more });
  const drawer = (m: Mail) => renderToStaticMarkup(<MailDrawer mail={m} fleet={[{ id: 3 } as Truck]} companyName={(id) => (id === 8 ? 'Tauern Express' : undefined)} now={now} onClose={nothing} />);

  it('have a button for each answer, and none after that', () => {
    expect(drawer(mail([tyre])).match(/class="mail-option"/g)).toHaveLength(2);
    expect(drawer(mail([{ ...tyre, isOpen: false, answer: 'quick' }], { answers: new Map([[7, quick]]) }))).toContain('Decided: quick service truck, €280');
    expect(drawer(mail([old]))).not.toContain('mail-option');
  });

  it('say that the police may be gone, and ask nothing about a closed stop', () => {
    const html = drawer(mail([radio, closed]));
    expect(html).toContain('The police may be gone before your truck gets there.');
    expect(html).toContain('Drive on');
    expect(html.match(/class="mail-option"/g)).toHaveLength(2);
    expect(drawer(mail([tyre]))).not.toContain('police');
  });

  it('are friendly also when there is none', () => {
    expect(drawer(mail([]))).toContain('No messages yet');
    expect(drawer(mail(null))).toContain('No messages yet');
  });

  it('are on Home only while a driver waits', () => {
    const card = (list: DriverMessage[] | null) => renderToStaticMarkup(<MailCard list={list} now={now} />);
    expect([card(null), card([old])]).toEqual(['', '']);
    expect(card([tyre, jam])).toContain('2 drivers need an answer');
  });
});
