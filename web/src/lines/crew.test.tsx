import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Carrier, Line, LineQuote } from './api';
import { CrewPart } from './CrewPart';
import type { Crew, CrewMessage, CrewQuote, Member } from './crewApi';
import { CrewSeats } from './CrewSeats';
import { fitting, memberState, savesText, seatText, unread, withArticle } from './crewWords';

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

  it('have news only for the line of their carrier', () => {
    const message = (id: number, on: number, isRead: boolean) => ({ id, carrier: on, isRead }) as CrewMessage;
    expect(unread({ messages: [message(1, 3, false), message(2, 3, true), message(3, 4, false)] } as unknown as Crew, line)).toBe(1);
    expect(unread(null, line)).toBe(0);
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
