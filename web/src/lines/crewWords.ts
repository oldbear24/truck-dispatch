import { clock, duration, money, plural } from '../format';
import type { Line } from './api';
import type { Crew, CrewQuote, Member, Role, Seat } from './crewApi';
import { nameOf } from './words';

export const roleName: Record<Role, string> = { engineDriver: 'Engine driver', captain: 'Captain', firstOfficer: 'First officer', skipper: 'Skipper', deckhand: 'Deckhand' };
export const lowRole = (role: Role): string => roleName[role].toLowerCase();
export const withArticle = (role: Role): string => `${role === 'engineDriver' ? 'an' : 'a'} ${lowRole(role)}`;

export const seatName: Record<Seat | 'pupil', string> = {
  driver1: 'First half of the way', driver2: 'Second half of the way', captain: 'Captain', firstOfficer: 'First officer',
  skipper: 'Skipper', deckhand: 'Deckhand', skipper2: 'Skipper of the second crew', deckhand2: 'Deckhand of the second crew', pupil: 'Learns beside the others',
};

/** What somebody does now. */
export function memberState(m: Member, line: Line | undefined, now: number, cityName: (id: string) => string): string {
  const carrier = line?.carriers.find((c) => c.id === m.carrier);
  if (!line || !carrier) return m.city ? `Free, in ${cityName(m.city)}` : 'Free';
  const name = nameOf(line.kind, carrier);
  if (m.readyAt !== null && m.readyAt > now) return `On the way to ${name}, there at ${clock(m.readyAt)}`;
  if (m.seat === 'pupil') return `Learns on ${name}${m.lessons ? `, ${m.lessons.done} of ${plural(m.lessons.of, 'trip')}` : ''}`;
  if (carrier.trip?.state === 'underway') return `On the way with ${name}`;
  if (m.restedAt !== null && m.restedAt > now) return `Rests until ${clock(m.restedAt)}. Works on ${name}`;
  return `Works on ${name}`;
}

/** Those who can sit in a seat: of the right job, and not learning any more. Whoever is free comes first. */
export const fitting = ({ members }: Pick<Crew, 'members'>, role: Role): Member[] =>
  members.filter((m) => m.role === role && m.seat !== 'pupil' && m.lessons === null).sort((a, b) => Number(a.carrier !== null) - Number(b.carrier !== null) || a.name.localeCompare(b.name));

/** One seat in a plan: who sits there and what that costs. `isBad` if the own person cannot go. */
export function seatText({ member, why, readyAt, price }: CrewQuote['seats'][number], owner: Pick<Member, 'name'> | undefined): { text: string; isBad: boolean } {
  const own = owner?.name ?? 'Your own person';
  if (why) {
    const when = readyAt === null ? '' : clock(readyAt);
    const state = why === 'tired' ? `is too tired${when && ` until ${when}`}` : `is not there ${when ? `before ${when}` : 'yet'}`;
    return { isBad: true, text: `${own} ${state}. A hired person goes instead, for ${money(price)}` };
  }
  return { isBad: false, text: member === null ? `A hired person, ${money(price)}` : `${own}, ${money(price)}` };
}

/** What own people are worth on this trip. Undefined if nobody of the company goes. */
export const savesText = ({ saves }: Pick<CrewQuote, 'saves'>): string | undefined =>
  (saves > 0 ? `Your own people make this trip ${money(saves)} cheaper.` : saves < 0 ? `Your own people make this trip ${money(-saves)} dearer.` : undefined);

/** The two ways of a boat through the night, each with what the server says about it. */
export const nightText = (isAtAnchor: boolean, atAnchorMs: number): string =>
  (isAtAnchor ? `The first crew does everything, and sleeps from 21:00 to 07:00.${atAnchorMs > 0 ? ` The boat lies at anchor for ${duration(atAnchorMs)}.` : ''}` : 'With a second crew, it goes on day and night.');

/** New messages from the people of one line. */
export const unread = (crew: Crew | null, { carriers }: Pick<Line, 'carriers'>): number => crew?.messages.filter((m) => !m.isRead && carriers.some((c) => c.id === m.carrier)).length ?? 0;
