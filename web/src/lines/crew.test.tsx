import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Driver } from '../api';
import type { Carrier, Line, LineQuote } from './api';
import { CrewPart } from './CrewPart';
import type { Crew, CrewMessage, CrewQuote, Member } from './crewApi';
import { CrewSeats } from './CrewSeats';
import { CrewInterview } from './CrewInterview';
import { CrewMember } from './CrewMember';
import { fitting, freeSeats, groupsOf, memberState, savesText, seatText, unread, withArticle } from './crewWords';
import { LearnJob } from './LearnJob';
import { roles } from './roles';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const now = new Date(2027, 0, 1, 12, 0).getTime();
const carrier = { id: 3, number: 1, name: 'Klara', model: 'm', stop: 'a', trip: null, crew: [{ seat: 'driver1', role: 'engineDriver', member: null }, { seat: 'driver2', role: 'engineDriver', member: 7 }] } as unknown as Carrier;
const line = { id: 'rail', kind: 'train', carriers: [carrier] } as unknown as Line;
const marta: Member = { id: 7, name: 'Marta', age: 40, face: 3, homeCity: 'prague', role: 'engineDriver', wagePerHour: 1_750, carrier: 3, seat: 'driver2', city: null, readyAt: null, restedAt: null, trips: 12, knows: 9, traits: [], lessons: null, wasDriver: null };
const city = (id: string) => id.toUpperCase();
const seat: CrewQuote['seats'][number] = { seat: 'driver1', role: 'engineDriver', member: 7, why: null, readyAt: null, hoursMs: 1, price: 14_000, hiredPrice: 29_000 };

describe('the people of a carrier', () => {
  it('say what they do now', () => {
    const say = (m: Partial<Member>, l: Line | undefined = line) => memberState({ ...marta, ...m }, l, now, city);
    expect(say({})).toBe('Works on Klara');
    expect(say({ carrier: null, city: 'prague' })).toBe('Free, in PRAGUE');
    expect(say({ readyAt: now + 3_600_000 })).toBe('On the way to Klara, there at 13:00');
    expect(say({ readyAt: now - 1 })).toBe('Works on Klara');
    expect(say({ restedAt: now + 5_400_000 })).toBe('Rests until 13:30. Works on Klara');
    expect(say({ seat: 'pupil', lessons: { done: 1, of: 3 } })).toBe('Learns on Klara, 1 of 3 trips');
    expect(say({}, { ...line, carriers: [{ ...carrier, trip: { state: 'underway' } } as Carrier] })).toBe('On the way with Klara');
  });

  it('sit only where they can work, and who is free comes first', () => {
    const all: Member[] = [marta, { ...marta, id: 8, name: 'Adam', carrier: null }, { ...marta, id: 9, seat: 'pupil' }, { ...marta, id: 10, role: 'skipper' }];
    expect(fitting({ members: all }, 'engineDriver').map((m) => m.id)).toEqual([8, 7]);
    expect([withArticle('engineDriver'), withArticle('firstOfficer')]).toEqual(['an engine driver', 'a first officer']);
  });

  it('cost what the plan says, and a hired person goes for who cannot', () => {
    expect(seatText({ ...seat, member: null, price: 29_000 }, undefined)).toEqual({ isBad: false, text: 'A hired person, €290' });
    expect(seatText(seat, marta)).toEqual({ isBad: false, text: 'Marta, €140' });
    expect(seatText({ ...seat, why: 'tired', readyAt: now, price: 29_000 }, marta)).toEqual({ isBad: true, text: 'Marta is too tired until 12:00. A hired person goes instead, for €290' });
    expect(seatText({ ...seat, member: null, why: 'coming', readyAt: now, price: 29_000 }, marta).text).toBe('Marta is not there before 12:00. A hired person goes instead, for €290');
    expect(seatText({ ...seat, member: null, why: 'coming', price: 29_000 }, marta).text).toBe('Marta is not there yet. A hired person goes instead, for €290');
    expect([savesText({ saves: 27_500 }), savesText({ saves: 0 }), savesText({ saves: -500 })]).toEqual(['Your own people make this trip €275 cheaper.', undefined, 'Your own people make this trip €5 dearer.']);
  });

  it('can take a seat with a hired person, if it stands without a plan', () => {
    expect(freeSeats([line], 'engineDriver').map((s) => [s.carrier.id, s.seat])).toEqual([[3, 'driver1']]);
    expect(freeSeats([{ ...line, carriers: [{ ...carrier, trip: {} as Carrier['trip'] }] }], 'engineDriver')).toEqual([]);
    expect(freeSeats([line], 'skipper')).toEqual([]);
  });

  it('are counted in the menu until somebody has read what they say', () => {
    const message = (isRead: boolean) => ({ isRead }) as CrewMessage;
    expect([unread({ messages: [message(false), message(true), message(false)] }), unread({ messages: [] }), unread(null)]).toEqual([2, 0, 0]);
  });

  it('stand in one list, each job in one group', () => expect(groupsOf.flatMap((g) => g.roles)).toEqual([...roles]));

  it('have a page like a driver', () => {
    const html = (m: Partial<Member>, messages: CrewMessage[] = []) => renderToStaticMarkup(<CrewMember member={{ ...marta, ...m }} line={line} all={[line]} messages={messages} now={now} onGone={() => {}} />);
    expect(html({ traits: [{ id: 'saver', text: 'Lets it roll.' }] }, [{ id: 1, at: now, text: 'We are there!' } as CrewMessage])).toMatch(/Marta, 40.*Engine driver, at home in.*€17\.50 per hour.*12, 9 with Klara.*What you know about Marta.*Lets it roll\..*Klara.*Works on Klara.*What Marta says.*We are there!.*Part ways.*Let Marta go/s);
    expect(html({ carrier: null, seat: null, city: 'prague' })).toMatch(/A hired person sits there now.*Work on Klara/s);
    expect(html({ wasDriver: 5 })).toMatch(/Back to the trucks.*Send Marta back to the trucks/s);
  });

  const crew = { members: [], applicants: [], messages: [], adverts: [{ role: 'engineDriver', line: 'rail', price: 25_000, canPlace: true, why: null }], school: [{ role: 'engineDriver', line: 'rail', price: 150_000, trips: 3, why: null, licensed: [8] }] } as Crew;
  it('are found with an advert, and three of them wait then', () => {
    const html = (c: Crew) => renderToStaticMarkup(<CrewInterview role="engineDriver" line={line} crew={c} balance={1_000_000} speed={4} now={now} />);
    expect(html(crew)).toMatch(/Find an engine driver.*Engine driver wanted.*Job advert.*€250.*Place the advert/s);
    expect(html({ ...crew, applicants: [{ ...marta, words: 'I like trains.', until: now + 3_600_000 }, { ...marta, id: 9, role: 'skipper', words: '', until: now + 1 }] })).toMatch(/Who should be your engine driver\?.*until 13:00.*Marta, 40.*I like trains\./s);
  });

  it('can be truck drivers who learn it, but not the player', () => {
    const html = (d: Partial<Driver>) => renderToStaticMarkup(<LearnJob driver={{ id: 5, name: 'Petr', canLeave: true, isOwner: false, ...d } as Driver} lines={{ lines: [line] }} crew={crew} balance={1} onDone={() => {}} />);
    expect(html({})).toMatch(/Learn another job.*Engine driver.*3 trips beside the others, for half of the wage.*Teach, €1,500/s);
    expect(html({ id: 8 })).toContain('Go back to this job, free');
    expect([html({ isOwner: true }), html({ canLeave: false })]).toEqual(['', '']);
  });

  it('stand on the page of the carrier, and nothing does with an older server', () => {
    expect(renderToStaticMarkup(<CrewSeats line={line} carrier={carrier} now={now} />)).toMatch(/First half of the way.*A hired person.*Second half of the way.*Your people/s);
    const pupil = { ...carrier, crew: [{ seat: 'pupil', role: 'engineDriver', member: 9 }] } as unknown as Carrier;
    expect(renderToStaticMarkup(<CrewSeats line={line} carrier={pupil} now={now} />)).toMatch(/Learns beside the others(?!.*<select)/s);
    expect(renderToStaticMarkup(<CrewSeats line={line} carrier={{ ...carrier, crew: undefined }} now={now} />)).toBe('');
  });

  it('let the player choose the night of a boat, with both prices', () => {
    const quote = (cost: number, atAnchorMs: number) => ({ cost, departsAt: now, arrivesAt: now + 3_600_000, crew: { seats: [seat], saves: 0, ownAt: null, atAnchorMs } }) as unknown as LineQuote;
    const html = renderToStaticMarkup(<CrewPart quote={quote(300_000, 0)} night={{ atAnchor: false, other: quote(250_000, 1_800_000), onChange: () => {} }} />);
    expect(html).toMatch(/Day and night, €3,000.*At anchor, €2,500.*lies at anchor for 30 min/s);
    expect(renderToStaticMarkup(<CrewPart quote={{} as LineQuote} />)).toBe('');
  });
});
